import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  buildUserClaimOperation,
  CORE_TABLES,
  isNotFoundError,
  isTransactionConflictError,
  isUniqueViolationError,
  listAllRows,
  Role,
  runTablesDbTransaction,
  stageOperations,
  type BoothRow,
  type UserRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { buildAuditLogRow } from '@/lib/audit/log';
import { broadcastAuditEvent } from '@/lib/appwrite/server';
import { getClientIp } from '@/lib/security/rate-limiter';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';

const RowIdSchema = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/);
const ListMembersSchema = z.object({ boothId: RowIdSchema });
const RemoveMemberSchema = z.object({ boothId: RowIdSchema, userId: RowIdSchema }).strict();
const ChangeEmailSchema = z.object({
  boothId: RowIdSchema,
  userId: RowIdSchema,
  email: z.string().trim().toLowerCase().max(254).email(),
}).strict();

const REFUSALS = {
  notFound: { status: 404, error: 'ACCOUNT_NOT_FOUND', message: 'That account was already removed.' },
  staff: { status: 403, error: 'STAFF_ACCOUNT_PROTECTED', message: 'Staff accounts cannot be changed here.' },
  otherBooth: { status: 404, error: 'ACCOUNT_NOT_ON_BOOTH', message: 'That account is not on this booth. Close this form and refresh the list.' },
  boothNotFound: { status: 404, error: 'BOOTH_NOT_FOUND', message: 'That booth no longer exists. Refresh the list.' },
  lead: { status: 409, error: 'LEAD_ACCOUNT_PROTECTED', message: 'This is the lead account, so it cannot be removed. You can change its email.' },
  emailInUse: { status: 409, error: 'EMAIL_IN_USE', message: 'Another account already uses that email.' },
  invalidEmail: { status: 400, error: 'VALIDATION_FAILED', message: 'Enter a full email address, like name@example.com.' },
  changed: { status: 409, error: 'ACCOUNT_CHANGED', message: 'That account changed just now. Check the list, then try again.' },
} as const;

function refuse({ status, error, message }: (typeof REFUSALS)[keyof typeof REFUSALS]) {

  return NextResponse.json({ success: false, error, message }, { status });
}

// A booth stores no pointer to its lead: the booth form shows and edits its oldest account.
function boothAccountQueries(boothId: string): string[] {

  return [Query.equal('boothId', boothId), Query.equal('role', Role.EXHIBITOR), Query.orderAsc('$createdAt')];
}

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  const parsed = ListMembersSchema.safeParse({ boothId: new URL(request.url).searchParams.get('boothId') });
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'VALIDATION_FAILED' }, { status: 400 });
  }

  try {
    const accounts = await listAllRows<UserRow>(CORE_TABLES.USERS, boothAccountQueries(parsed.data.boothId));

    return NextResponse.json({
      success: true,
      members: accounts.map((account, index) => ({
        id: account.$id,
        fullName: account.fullName,
        email: account.email,
        isLead: index === 0,
      })),
    });
  } catch (error) {
    console.error('Failed to list booth accounts:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_FETCH_MEMBERS' }, { status: 500 });
  }
}

const orNull = (error: unknown) => (isNotFoundError(error) ? null : Promise.reject(error));

export async function PATCH(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const parsed = ChangeEmailSchema.safeParse(await readBoundedJson(request, 1024));
    if (!parsed.success) return refuse(REFUSALS.invalidEmail);

    const { boothId, userId, email } = parsed.data;
    const clientIp = getClientIp(request);

    // Changing the row ends the account's session on its next request. Votes only hold its ID.
    const refusal = await runTablesDbTransaction(async (tx) => {

      const [account, booth, sameEmail] = await Promise.all([
        tx.tablesDB
          .getRow<UserRow>({ databaseId: tx.databaseId, tableId: CORE_TABLES.USERS, rowId: userId })
          .catch(orNull),
        tx.tablesDB
          .getRow<BoothRow>({ databaseId: tx.databaseId, tableId: CORE_TABLES.BOOTHS, rowId: boothId })
          .catch(orNull),
        tx.tablesDB.listRows<UserRow>({
          total: false,
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.USERS,
          queries: [Query.equal('email', email), Query.limit(1)],
        }),
      ]);

      if (!account) return REFUSALS.notFound;
      if (account.role !== Role.EXHIBITOR) return REFUSALS.staff;
      if (!booth) return REFUSALS.boothNotFound;
      if (account.boothId !== boothId) return REFUSALS.otherBooth;
      if (account.email === email) return null;
      if (sameEmail.rows.length > 0) return REFUSALS.emailInUse;

      const auditRow = buildAuditLogRow({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: 'ADMIN_BOOTH_MEMBER_EMAIL',
        resource: 'BOOTHS',
        summary: `${session.fullName} (${session.role}) changed the sign-in email of ${account.fullName} on booth ${booth.code} from ${account.email} to ${email}.`,
        details: {
          boothId,
          boothCode: booth.code,
          userId: account.$id,
          previousEmail: account.email,
          email,
          fullName: account.fullName,
        },
        ipAddress: clientIp,
      });

      await stageOperations(tx, [
        buildUserClaimOperation(account),
        { action: 'update', tableId: CORE_TABLES.USERS, rowId: account.$id, data: { email } },
        { action: 'create', tableId: CORE_TABLES.AUDIT_LOGS, rowId: auditRow.rowId, data: auditRow.data },
      ]);

      return null;
    });

    if (refusal) return refuse(refusal);

    void broadcastAuditEvent({
      eventType: 'AUDIT_EVENT',
      action: 'ADMIN_BOOTH_MEMBER_EMAIL',
      resource: 'BOOTHS',
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json({ success: true, email });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (isNotFoundError(error)) return refuse(REFUSALS.notFound);
    if (isUniqueViolationError(error) || isTransactionConflictError(error)) return refuse(REFUSALS.changed);

    console.error('Failed to change a booth account email:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_CHANGE_EMAIL' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const parsed = RemoveMemberSchema.safeParse(await readBoundedJson(request, 1024));
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'VALIDATION_FAILED' }, { status: 400 });
    }

    const { boothId, userId } = parsed.data;
    const clientIp = getClientIp(request);

    // Deleting the row ends the session on its next request, stops sign-in and frees the email.
    // Votes keep the old ID and stay counted.
    const refusal = await runTablesDbTransaction(async (tx) => {

      const [account, booth, lead] = await Promise.all([
        tx.tablesDB
          .getRow<UserRow>({ databaseId: tx.databaseId, tableId: CORE_TABLES.USERS, rowId: userId })
          .catch(orNull),
        tx.tablesDB
          .getRow<BoothRow>({ databaseId: tx.databaseId, tableId: CORE_TABLES.BOOTHS, rowId: boothId })
          .catch(orNull),
        tx.tablesDB.listRows<UserRow>({
          total: false,
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.USERS,
          queries: [...boothAccountQueries(boothId), Query.limit(1)],
        }),
      ]);

      if (!account) return REFUSALS.notFound;
      if (account.role !== Role.EXHIBITOR) return REFUSALS.staff;
      if (!booth) return REFUSALS.boothNotFound;
      if (account.boothId !== boothId) return REFUSALS.otherBooth;
      if (lead.rows[0]?.$id === account.$id) return REFUSALS.lead;

      const auditRow = buildAuditLogRow({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: 'ADMIN_BOOTH_MEMBER_REMOVE',
        resource: 'BOOTHS',
        summary: `${session.fullName} (${session.role}) removed the booth account of ${account.fullName} (${account.email}) from booth ${booth.code}.`,
        details: {
          boothId,
          boothCode: booth.code,
          userId: account.$id,
          email: account.email,
          fullName: account.fullName,
        },
        ipAddress: clientIp,
      });

      await stageOperations(tx, [
        buildUserClaimOperation(account),
        { action: 'create', tableId: CORE_TABLES.AUDIT_LOGS, rowId: auditRow.rowId, data: auditRow.data },
      ]);
      await tx.tablesDB.deleteRow({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.USERS,
        rowId: account.$id,
        transactionId: tx.transactionId,
      });

      return null;
    });

    if (refusal) return refuse(refusal);

    void broadcastAuditEvent({
      eventType: 'AUDIT_EVENT',
      action: 'ADMIN_BOOTH_MEMBER_REMOVE',
      resource: 'BOOTHS',
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (isNotFoundError(error)) return refuse(REFUSALS.notFound);
    if (isUniqueViolationError(error) || isTransactionConflictError(error)) return refuse(REFUSALS.changed);

    console.error('Failed to remove a booth account:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_REMOVE_MEMBER' }, { status: 500 });
  }
}
