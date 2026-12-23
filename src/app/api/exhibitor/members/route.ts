import { NextResponse } from 'next/server';
import { ID, Query } from 'node-appwrite';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import {
  CORE_TABLES,
  Role,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  isUniqueViolationError,
  listAllRows,
  type BoothRow,
  type UserRow,
} from '@/lib/db/tablesdb';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { getCurrentUser, type SessionPayload } from '@/lib/auth/session';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { getClientIp } from '@/lib/security/rate-limiter';

const CreateCoExhibitorSchema = z.object({
  email: z
    .string()
    .trim()
    .email('A valid email address is required.')
    .toLowerCase(),
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(100, 'Full name cannot exceed 100 characters.'),
  password: z
    .string()
    .min(6, 'Password must be at least 6 characters.')
    .max(100, 'Password cannot exceed 100 characters.'),
});

const FIELD_LABELS: Record<string, string> = {
  email: 'email',
  fullName: 'full name',
  password: 'password',
};

function describeInvalidField(error: z.ZodError): string {

  const issue = error.issues[0];
  const label = FIELD_LABELS[String(issue?.path[0])];
  if (!issue || !label) return 'Check the teammate details and try again.';

  // Zod's own wording for a wrong value type is not meant for readers.
  return issue.code === 'invalid_type' ? `Check the ${label} field.` : `Check the ${label} field. ${issue.message}`;
}

function formatMemberResponse(user: UserRow) {

  return {
    id: user.$id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    boothId: user.boothId,
    createdAt: user.$createdAt,
    updatedAt: user.$updatedAt,
  };
}

async function resolveTargetBoothId(session: SessionPayload): Promise<string | null> {

  if (session.boothId) {
    return session.boothId;
  }

  if (session.role === 'ADMIN') {
    const tablesDB = getTablesDB();
    const firstBoothResult = await tablesDB.listRows<BoothRow>({
      total: false,
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.orderAsc('code'), Query.limit(1)],
    });
    return firstBoothResult.rows[0]?.$id ?? null;
  }

  return null;
}

export async function GET() {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  if (session.role !== 'EXHIBITOR' && session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  const targetBoothId = await resolveTargetBoothId(session);
  if (!targetBoothId) {
    return NextResponse.json(
      { success: false, error: 'NO_BOOTH_ASSIGNED', message: 'No booth is assigned to this account.' },
      { status: 400 }
    );
  }

  const members = await listAllRows<UserRow>(CORE_TABLES.USERS, [
    Query.equal('boothId', targetBoothId),
    Query.equal('role', Role.EXHIBITOR),
    Query.orderAsc('$createdAt'),
  ]);

  return NextResponse.json({
    success: true,
    members: members.map(formatMemberResponse),
  });
}

export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  if (session.role !== 'EXHIBITOR' && session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  // Derive target booth strictly from verified session
  const targetBoothId = await resolveTargetBoothId(session);
  if (!targetBoothId) {
    return NextResponse.json(
      { success: false, error: 'NO_BOOTH_ASSIGNED', message: 'No booth is assigned to this exhibitor account.' },
      { status: 400 }
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await readBoundedJson(request, 2048);
  } catch (error) {
    return NextResponse.json(
      { success: false, error: 'INVALID_JSON', message: 'Malformed JSON payload.' },
      { status: error instanceof RequestBodyError ? error.status : 400 }
    );
  }

  const parseResult = CreateCoExhibitorSchema.safeParse(rawJson);
  if (!parseResult.success) {
    return NextResponse.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: describeInvalidField(parseResult.error),
        details: parseResult.error.flatten(),
      },
      { status: 400 }
    );
  }

  const { email, fullName, password } = parseResult.data;
  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  // Verify email is not already registered in the system
  const existingUsers = await tablesDB.listRows<UserRow>({
    total: false,
    databaseId,
    tableId: CORE_TABLES.USERS,
    queries: [Query.equal('email', email), Query.limit(1)],
  });

  if (existingUsers.rows.length > 0) {
    return NextResponse.json(
      {
        success: false,
        error: 'EMAIL_ALREADY_EXISTS',
        message: 'A user account with this email address already exists.',
      },
      { status: 409 }
    );
  }

  // Verify target booth exists
  let booth: BoothRow;
  try {
    booth = await tablesDB.getRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: targetBoothId,
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json(
        { success: false, error: 'BOOTH_NOT_FOUND', message: 'Assigned booth record not found.' },
        { status: 404 }
      );
    }
    throw error;
  }

  try {
    const passwordHash = await bcrypt.hash(password, 10);

    const newMember = await tablesDB.createRow<UserRow>({
      databaseId,
      tableId: CORE_TABLES.USERS,
      rowId: ID.unique(),
      data: {
        email,
        fullName,
        passwordHash,
        role: Role.EXHIBITOR,
        boothId: targetBoothId,
      },
    });

    const clientIp = getClientIp(request);
    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'EXHIBITOR_COEXHIBITOR_CREATE',
      resource: 'BOOTHS',
      summary: createHumanReadableSummary('EXHIBITOR_COEXHIBITOR_CREATE', {
        actorName: session.fullName,
        actorRole: session.role,
        actorEmail: session.email,
        boothCode: booth.code,
        projectTitle: booth.projectTitle,
        details: `Added ${newMember.fullName} (${newMember.email}) to booth ${booth.code}`,
      }),
      details: {
        boothId: targetBoothId,
        boothCode: booth.code,
        newUserId: newMember.$id,
        newUserEmail: newMember.email,
        newUserName: newMember.fullName,
        clientIp,
      },
      ipAddress: clientIp,
    });

    return NextResponse.json(
      {
        success: true,
        member: formatMemberResponse(newMember),
      },
      { status: 201 }
    );
  } catch (error) {
    if (isUniqueViolationError(error)) {
      return NextResponse.json(
        {
          success: false,
          error: 'EMAIL_ALREADY_EXISTS',
          message: 'A user account with this email address already exists.',
        },
        { status: 409 }
      );
    }
    console.error('Failed to create co-exhibitor user:', error);
    return NextResponse.json(
      { success: false, error: 'CREATION_FAILED', message: 'Database error occurred while creating member.' },
      { status: 500 }
    );
  }
}
