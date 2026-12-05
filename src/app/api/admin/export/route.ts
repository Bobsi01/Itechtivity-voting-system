import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  listAllRows,
  type AuditLogRow,
  type AwardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type RegistrationTransactionRow,
  type UserRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';

function escapeCsvField(field: unknown): string {

  if (field === null || field === undefined) {
    return '""';
  }
  const rawStr = String(field);
  const safeStr = /^[=+\-@\t\r]/.test(rawStr) ? `'${rawStr}` : rawStr;
  const escaped = safeStr.replace(/"/g, '""');
  return `"${escaped}"`;
}

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED_ADMIN_ACTION' },
      { status: 403 }
    );
  }

  const clientIp = getClientIp(request);
  const rateCheck = rateLimiter.check(`export:${session.userId || clientIp}`, 15, 60 * 1000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { success: false, error: 'RATE_LIMIT_EXCEEDED' },
      { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfterSeconds || 60) } }
    );
  }

  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type') || 'standings';
  if (!z.enum(['standings', 'votes', 'registrations', 'audit']).safeParse(type).success) {
    return NextResponse.json({ success: false, error: 'INVALID_EXPORT_TYPE' }, { status: 400 });
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  await recordAuditLog({
    userId: session.userId,
    actorName: session.fullName,
    actorEmail: session.email,
    actorRole: session.role,
    action: 'ADMIN_EXPORT_CSV',
    resource: 'REPORTS',
    summary: createHumanReadableSummary('ADMIN_EXPORT_CSV', {
      actorName: session.fullName,
      actorRole: session.role,
      details: `${type.toUpperCase()} data export downloaded`,
    }),
    details: { exportType: type, timestamp },
    ipAddress: clientIp,
  });

  if (type === 'standings') {
    const [booths, awards, tallies] = await Promise.all([
      listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')]),
      listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.orderAsc('slotNumber')]),
      listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES),
    ]);

    const boothVoteCounts = new Map<string, { total: number; awards: Map<string, number> }>();
    for (const b of booths) {
      boothVoteCounts.set(b.$id, { total: 0, awards: new Map() });
    }

    for (const tally of tallies) {
      const bData = boothVoteCounts.get(tally.boothId);
      if (bData) {
        bData.total += tally.voteCount;
        const currentCount = bData.awards.get(tally.awardId) || 0;
        bData.awards.set(tally.awardId, currentCount + tally.voteCount);
      }
    }

    const awardHeaders = awards.map((a) => `Slot ${a.slotNumber} (${a.title})`);
    const headerRow = [
      'Rank',
      'Booth Code',
      'Project Title',
      'Category',
      'Table Number',
      'Team Members',
      'Total Votes',
      ...awardHeaders,
    ];

    const sortedBooths = [...booths].sort((a, b) => {
      const totalA = boothVoteCounts.get(a.$id)?.total || 0;
      const totalB = boothVoteCounts.get(b.$id)?.total || 0;
      return totalB - totalA;
    });

    const rows = sortedBooths.map((booth, idx) => {
      const bData = boothVoteCounts.get(booth.$id);
      const total = bData?.total || 0;
      const awardCols = awards.map((a) => bData?.awards.get(a.$id) || 0);

      return [
        idx + 1,
        booth.code,
        booth.projectTitle,
        booth.capstoneCategory,
        booth.tableNumber || '',
        booth.teamMembers || '',
        total,
        ...awardCols,
      ]
        .map(escapeCsvField)
        .join(',');
    });

    const csvContent = [headerRow.map(escapeCsvField).join(','), ...rows].join('\r\n');

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itechtivity-2027-official-standings-${timestamp}.csv"`,
      },
    });
  }

  if (type === 'votes') {
    const [votes, booths, awards, users] = await Promise.all([
      listAllRows<VoteRow>(CORE_TABLES.VOTES, [Query.orderAsc('scannedAt')]),
      listAllRows<BoothRow>(CORE_TABLES.BOOTHS),
      listAllRows<AwardRow>(CORE_TABLES.AWARDS),
      listAllRows<UserRow>(CORE_TABLES.USERS),
    ]);

    const boothMap = new Map(booths.map((b) => [b.$id, b]));
    const awardMap = new Map(awards.map((a) => [a.$id, a]));
    const userMap = new Map(users.map((u) => [u.$id, u]));

    const headerRow = [
      'Vote ID',
      'Timestamp (UTC)',
      'Stub Serial',
      'Card Serial',
      'Booth Code',
      'Project Title',
      'Award Slot',
      'Award Title',
      'Scanned By User',
    ];

    const rows = votes.map((v) => {
      const booth = boothMap.get(v.boothId);
      const award = awardMap.get(v.awardId);
      const scanner = userMap.get(v.scannedByUserId);

      return [
        v.$id,
        v.scannedAt || v.$createdAt,
        v.stubSerial || '',
        v.cardSerial || '',
        booth?.code || '',
        booth?.projectTitle || '',
        award?.slotNumber ?? '',
        v.awardTitle || award?.title || '',
        scanner?.fullName || '',
      ]
        .map(escapeCsvField)
        .join(',');
    });

    const csvContent = [headerRow.map(escapeCsvField).join(','), ...rows].join('\r\n');

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itechtivity-2027-vote-audit-trail-${timestamp}.csv"`,
      },
    });
  }

  if (type === 'registrations') {
    const [transactions, users] = await Promise.all([
      listAllRows<RegistrationTransactionRow>(CORE_TABLES.REGISTRATION_TRANSACTIONS, [
        Query.orderDesc('$createdAt'),
      ]),
      listAllRows<UserRow>(CORE_TABLES.USERS),
    ]);

    const userMap = new Map(users.map((u) => [u.$id, u]));

    const headerRow = [
      'Transaction ID',
      'Timestamp (UTC)',
      'Buyer Type',
      'Buyer Name',
      'Student Number',
      'Program',
      'Year & Section',
      'Affiliation',
      'Contact Info',
      'Quantity Bought',
      'Bound Card Serials',
      'Processed By Desk Officer',
    ];

    const rows = transactions.map((t) => {
      const clerk = userMap.get(t.processedByUserId);

      return [
        t.$id,
        t.$createdAt,
        t.buyerType,
        t.buyerName,
        t.studentNumber || '',
        t.program || '',
        t.yearAndSection || '',
        t.affiliation || '',
        t.contactInfo || '',
        t.quantityBought,
        t.cardSerialsText || '',
        clerk?.fullName || '',
      ]
        .map(escapeCsvField)
        .join(',');
    });

    const csvContent = [headerRow.map(escapeCsvField).join(','), ...rows].join('\r\n');

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itechtivity-2027-registration-demographics-${timestamp}.csv"`,
      },
    });
  }

  if (type === 'audit') {
    const logs = await listAllRows<AuditLogRow>(CORE_TABLES.AUDIT_LOGS, [
      Query.orderDesc('$createdAt'),
    ]);

    const headerRow = [
      'Timestamp',
      'Action',
      'Resource',
      'Actor Name',
      'Actor Email',
      'Actor Role',
      'IP Address',
      'Summary',
    ];

    const rows = logs.map((log) =>
      [
        log.$createdAt,
        log.action,
        log.resource,
        log.actorName || 'System',
        log.actorEmail || '',
        log.actorRole || 'SYSTEM',
        log.ipAddress || '',
        log.summary || log.action,
      ]
        .map(escapeCsvField)
        .join(',')
    );

    const csvContent = [headerRow.map(escapeCsvField).join(','), ...rows].join('\r\n');

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itech2027-audit-logs-${timestamp}.csv"`,
      },
    });
  }

  return NextResponse.json(
    { success: false, error: 'INVALID_EXPORT_TYPE' },
    { status: 400 }
  );
}
