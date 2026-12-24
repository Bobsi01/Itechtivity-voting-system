import { NextResponse } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  type BoothRow,
  type UserRow,
} from '@/lib/db/tablesdb';
import { setSessionCookie } from '@/lib/auth/session';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';

const LoginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(100),
}).strict();

// Precomputed bcrypt hash used to normalize execution time against user enumeration (SEC-09)
const DUMMY_BCRYPT_HASH = '$2a$10$w095F9wY41R5cR42B8s1..4bEslN2D82W9.K8hR8v1bE5kQz2oG7W';

// Short on purpose: the whole venue can share one address, so one lock stops every desk.
const LOGIN_LOCK_WINDOW_MS = 2 * 60 * 1000;

export async function POST(request: Request) {

  const clientIp = getClientIp(request);
  const rateLimitKey = `login:${clientIp}`;
  // At most 5 attempts per client IP in each window
  const rateCheck = rateLimiter.check(rateLimitKey, 5, LOGIN_LOCK_WINDOW_MS);

  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: 'TOO_MANY_ATTEMPTS',
        message: `Too many failed login attempts. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rateCheck.retryAfterSeconds || 60) },
      }
    );
  }

  try {
    const body = await readBoundedJson(request, 2048);
    const parsed = LoginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'INVALID_CREDENTIALS_FORMAT' },
        { status: 400 }
      );
    }

    const { email, password } = parsed.data;
    const normalizedEmail = email.toLowerCase();
    const emailRateKey = `login-email:${normalizedEmail}`;
    const emailRateCheck = rateLimiter.check(emailRateKey, 8, LOGIN_LOCK_WINDOW_MS);

    if (!emailRateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'TOO_MANY_ATTEMPTS',
          message: `Too many failed login attempts. Please retry in ${emailRateCheck.retryAfterSeconds} seconds.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(emailRateCheck.retryAfterSeconds || 60) },
        }
      );
    }

    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();
    const userResult = await tablesDB.listRows<UserRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.USERS,
      queries: [Query.equal('email', normalizedEmail), Query.limit(1)],
    });
    const user = userResult.rows[0] ?? null;

    if (!user) {
      // SEC-09: Perform dummy bcrypt comparison to neutralize timing side-channel attacks
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);

      await recordAuditLog({
        action: 'AUTH_LOGIN_FAILED',
        resource: 'AUTH',
        summary: createHumanReadableSummary('AUTH_LOGIN_FAILED', {
          actorEmail: email,
        }),
        details: { attemptedEmail: email, reason: 'USER_NOT_FOUND' },
        ipAddress: clientIp,
      });

      return NextResponse.json(
        { success: false, error: 'INVALID_EMAIL_OR_PASSWORD' },
        { status: 401 }
      );
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      await recordAuditLog({
        userId: user.$id,
        actorName: user.fullName,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'AUTH_LOGIN_FAILED',
        resource: 'AUTH',
        summary: createHumanReadableSummary('AUTH_LOGIN_FAILED', {
          actorName: user.fullName,
          actorEmail: user.email,
          actorRole: user.role,
        }),
        details: { attemptedEmail: email, reason: 'INVALID_PASSWORD' },
        ipAddress: clientIp,
      });

      return NextResponse.json(
        { success: false, error: 'INVALID_EMAIL_OR_PASSWORD' },
        { status: 401 }
      );
    }

    let booth: BoothRow | null = null;
    if (user.boothId) {
      try {
        booth = await tablesDB.getRow<BoothRow>({
          databaseId,
          tableId: CORE_TABLES.BOOTHS,
          rowId: user.boothId,
        });
      } catch (boothError) {
        if (!isNotFoundError(boothError)) {
          throw boothError;
        }
      }
    }

    // Reset rate limiters on successful login
    rateLimiter.reset(rateLimitKey);
    rateLimiter.reset(emailRateKey);

    // Bind the signed session to the current account revision so account changes revoke it.
    await setSessionCookie({
      userId: user.$id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      boothId: user.boothId ?? null,
      accountVersion: user.$updatedAt,
    });

    await recordAuditLog({
      userId: user.$id,
      actorName: user.fullName,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'AUTH_LOGIN_SUCCESS',
      resource: 'AUTH',
      summary: createHumanReadableSummary('AUTH_LOGIN_SUCCESS', {
        actorName: user.fullName,
        actorEmail: user.email,
        actorRole: user.role,
      }),
      details: {
        role: user.role,
        boothCode: booth?.code ?? null,
      },
      ipAddress: clientIp,
    });

    return NextResponse.json({
      success: true,
      user: {
        id: user.$id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        boothId: user.boothId ?? null,
        boothCode: booth?.code ?? null,
      },
    });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.status }
      );
    }

    console.error('Login API error:', error);
    return NextResponse.json(
      { success: false, error: 'INTERNAL_SERVER_ERROR' },
      { status: 500 }
    );
  }
}
