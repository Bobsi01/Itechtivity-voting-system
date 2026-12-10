import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { ID, Query } from 'node-appwrite';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  listAllRows,
  Role,
  runTablesDbTransaction,
  type BoothAwardTallyRow,
  type BoothRow,
  type UserRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { invalidateReferenceData } from '@/lib/cache/reference-data';
import { broadcastAuditEvent } from '@/lib/appwrite/server';
import { getClientIp } from '@/lib/security/rate-limiter';
import { BoothProgramCodeSchema } from '@/lib/booths/program-schema';

const UpsertBoothSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .transform((val) => val.toUpperCase())
    .refine((val) => /^[A-Z0-9-]+$/.test(val), {
      message: 'Booth code must contain only uppercase letters, numbers, and hyphens',
    }),
  projectTitle: z.string().trim().min(2).max(160),
  capstoneCategory: z.string().trim().min(2).max(100),
  programCode: BoothProgramCodeSchema.nullable().optional(),
  teamMembers: z.string().trim().max(300).optional(),
  tableNumber: z.string().trim().max(40).optional(),
  logoUrl: z.string().trim().max(2000000).optional().nullable().or(z.literal('')),
  mapSlot: z
    .string()
    .trim()
    .regex(/^BOX-(0[1-9]|[1-3][0-9]|40)$/, {
      message: 'Map slot must match BOX-01 to BOX-40',
    })
    .nullable()
    .optional()
    .or(z.literal('')),
  exhibitorEmail: z.string().trim().email().optional().or(z.literal('')),
  exhibitorName: z.string().trim().max(100).optional(),
  exhibitorPassword: z.string().min(6).max(100).optional().or(z.literal('')),
});

export async function GET() {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const databaseId = getCoreDatabaseId();

    const [booths, exhibitors, tallies] = await Promise.all([
      listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')], databaseId),
      listAllRows<UserRow>(
        CORE_TABLES.USERS,
        [Query.equal('role', Role.EXHIBITOR)],
        databaseId
      ),
      listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [], databaseId),
    ]);

    const voteCountByBoothId = new Map<string, number>();
    for (const tally of tallies) {
      const current = voteCountByBoothId.get(tally.boothId) ?? 0;
      voteCountByBoothId.set(tally.boothId, current + (tally.voteCount ?? 0));
    }

    const exhibitorsByBoothId = new Map<string, Array<{ id: string; email: string; fullName: string }>>();
    for (const user of exhibitors) {
      if (!user.boothId) continue;
      const list = exhibitorsByBoothId.get(user.boothId) ?? [];
      list.push({
        id: user.$id,
        email: user.email,
        fullName: user.fullName,
      });
      exhibitorsByBoothId.set(user.boothId, list);
    }

    return NextResponse.json({
      success: true,
      booths: booths.map((booth) => ({
        id: booth.$id,
        code: booth.code,
        projectTitle: booth.projectTitle,
        capstoneCategory: booth.capstoneCategory,
        programCode: booth.programCode,
        teamMembers: booth.teamMembers,
        tableNumber: booth.tableNumber,
        logoUrl: booth.logoUrl,
        mapSlot: booth.mapSlot,
        voteCount: voteCountByBoothId.get(booth.$id) ?? 0,
        exhibitors: exhibitorsByBoothId.get(booth.$id) ?? [],
      })),
    });
  } catch (error) {
    console.error('Failed to fetch capstone booths:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_FETCH_BOOTHS' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const body = await readBoundedJson(request, 3 * 1024 * 1024);
    const parsed = UpsertBoothSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const {
      code,
      projectTitle,
      capstoneCategory,
      programCode,
      teamMembers,
      tableNumber,
      logoUrl,
      mapSlot,
      exhibitorEmail,
      exhibitorName,
      exhibitorPassword,
    } = parsed.data;

    const clientIp = getClientIp(request);

    // Atomically upsert the capstone booth and optional exhibitor account
    const result = await runTablesDbTransaction(async (tx) => {

      const normalizedMapSlot = mapSlot && mapSlot.length > 0 ? mapSlot : null;

      // Verify mapSlot is unoccupied or already assigned to the same booth code
      if (normalizedMapSlot) {
        const slotMatches = await tx.tablesDB.listRows<BoothRow>({
          total: false,
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTHS,
          queries: [Query.equal('mapSlot', normalizedMapSlot), Query.limit(1)],
        });
        const existingSlotBooth = slotMatches.rows[0];
        if (existingSlotBooth && existingSlotBooth.code !== code) {
          throw new Error(
            `MAP_SLOT_OCCUPIED: Slot ${normalizedMapSlot} is already assigned to booth ${existingSlotBooth.code}`
          );
        }
      }

      const existingBoothList = await tx.tablesDB.listRows<BoothRow>({
        total: false,
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.BOOTHS,
        queries: [Query.equal('code', code), Query.limit(1)],
      });
      const existingBooth = existingBoothList.rows[0];

      const boothId = existingBooth ? existingBooth.$id : ID.unique();
      const resolvedLogoUrl =
        logoUrl !== undefined ? (logoUrl || null) : (existingBooth?.logoUrl ?? null);
      const resolvedMapSlot =
        mapSlot !== undefined ? normalizedMapSlot : (existingBooth?.mapSlot ?? null);
      const resolvedProgramCode =
        programCode !== undefined ? programCode : (existingBooth?.programCode ?? null);
      const resolvedTableNumber = existingBooth
        ? (tableNumber || null)
        : (tableNumber || `Booth-${code}`);

      const boothData = {
        code,
        projectTitle,
        description: existingBooth?.description ?? null,
        websiteUrl: existingBooth?.websiteUrl ?? null,
        coverUrl: existingBooth?.coverUrl ?? null,
        capstoneCategory,
        programCode: resolvedProgramCode,
        teamMembers: teamMembers || null,
        tableNumber: resolvedTableNumber,
        logoUrl: resolvedLogoUrl,
        mapSlot: resolvedMapSlot,
      };

      if (existingBooth) {
        await tx.tablesDB.updateRow<BoothRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTHS,
          rowId: boothId,
          data: boothData,
          transactionId: tx.transactionId,
        });
      } else {
        await tx.tablesDB.createRow<BoothRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTHS,
          rowId: boothId,
          data: boothData,
          transactionId: tx.transactionId,
        });
      }

      if (exhibitorEmail && exhibitorEmail.length > 0) {
        const normalizedEmail = exhibitorEmail.toLowerCase();
        const userList = await tx.tablesDB.listRows<UserRow>({
          total: false,
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.USERS,
          queries: [Query.equal('email', normalizedEmail), Query.limit(1)],
        });
        const existingUser = userList.rows[0];

        if (existingUser) {
          if (existingUser.role !== Role.EXHIBITOR) {
            throw new Error(
              `CANNOT_REASSIGN_PRIVILEGED_USER: User with email ${normalizedEmail} holds role ${existingUser.role}`
            );
          }

          const passwordHash =
            exhibitorPassword && exhibitorPassword.length >= 6
              ? await bcrypt.hash(exhibitorPassword, 10)
              : existingUser.passwordHash;

          await tx.tablesDB.updateRow<UserRow>({
            databaseId: tx.databaseId,
            tableId: CORE_TABLES.USERS,
            rowId: existingUser.$id,
            data: {
              fullName: exhibitorName?.trim() || existingUser.fullName,
              passwordHash,
              role: Role.EXHIBITOR,
              boothId,
            },
            transactionId: tx.transactionId,
          });
        } else {
          const rawPassword =
            exhibitorPassword && exhibitorPassword.length >= 6
              ? exhibitorPassword
              : crypto.randomBytes(12).toString('base64url');
          const passwordHash = await bcrypt.hash(rawPassword, 10);

          await tx.tablesDB.createRow<UserRow>({
            databaseId: tx.databaseId,
            tableId: CORE_TABLES.USERS,
            rowId: ID.unique(),
            data: {
              email: normalizedEmail,
              fullName: exhibitorName?.trim() || `${code} Booth Lead`,
              passwordHash,
              role: Role.EXHIBITOR,
              boothId,
            },
            transactionId: tx.transactionId,
          });
        }
      }

      await recordAuditLog({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: 'ADMIN_BOOTH_UPSERT',
        resource: 'BOOTHS',
        summary: createHumanReadableSummary('ADMIN_BOOTH_UPSERT', {
          actorName: session.fullName,
          actorRole: session.role,
          boothCode: code,
          projectTitle,
        }),
        details: {
          boothId,
          code,
          projectTitle,
          mapSlot: resolvedMapSlot,
          exhibitorEmail: exhibitorEmail || null,
          programCode: resolvedProgramCode,
          passwordUpdated: Boolean(exhibitorPassword && exhibitorPassword.length >= 6),
          logoUpdated: Boolean(logoUrl),
        },
        ipAddress: clientIp,
        transactionId: tx.transactionId,
      });

      return {
        id: boothId,
        ...boothData,
      };
    });

    void broadcastAuditEvent({
      eventType: 'AUDIT_EVENT',
      action: 'ADMIN_BOOTH_UPSERT',
      resource: 'BOOTHS',
      timestamp: new Date().toISOString(),
    });

    invalidateReferenceData();

    return NextResponse.json({
      success: true,
      booth: result,
    });
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : '';
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Failed to upsert capstone booth:', error);

    if (rawMessage.startsWith('CANNOT_REASSIGN_PRIVILEGED_USER:')) {
      return NextResponse.json(
        { success: false, error: 'CANNOT_REASSIGN_PRIVILEGED_USER', message: rawMessage },
        { status: 409 }
      );
    }

    if (rawMessage.startsWith('MAP_SLOT_OCCUPIED:')) {
      return NextResponse.json(
        { success: false, error: 'MAP_SLOT_OCCUPIED', message: rawMessage },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { success: false, error: 'FAILED_TO_SAVE_BOOTH' },
      { status: 500 }
    );
  }
}
