import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CardStatus,
  CORE_TABLES,
  listAllRows,
  StubStatus,
  type AuditLogRow,
  type AwardRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type RegistrationTransactionRow,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { rankByVotes } from '@/lib/awards/standings';
import { buildCsv } from '@/lib/export/csv';
import { formatPaymentMethod, sumRefundsBySale } from '@/lib/registration/payment';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { formatFileTimestamp } from '@/lib/export/file-timestamp';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';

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
  const timestamp = formatFileTimestamp(new Date());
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

    const rankedBooths = rankByVotes(
      booths,
      (booth) => boothVoteCounts.get(booth.$id)?.total ?? 0,
      (booth) => booth.code
    );

    const rows = rankedBooths.map(({ item: booth, rank }) => {
      const bData = boothVoteCounts.get(booth.$id);
      const total = bData?.total || 0;
      const awardCols = awards.map((a) => bData?.awards.get(a.$id) || 0);

      return [
        rank,
        booth.code,
        booth.projectTitle,
        booth.capstoneCategory,
        booth.tableNumber || '',
        booth.teamMembers || '',
        total,
        ...awardCols,
      ];
    });

    const csvContent = buildCsv(headerRow, rows);

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itechtivity-2027-official-standings-${timestamp}.csv"`,
      },
    });
  }

  if (type === 'votes') {
    const [votes, voidedStubs, booths, awards, users] = await Promise.all([
      listAllRows<VoteRow>(CORE_TABLES.VOTES, [Query.orderAsc('scannedAt')]),
      listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [Query.equal('status', StubStatus.VOID), Query.select(['$id'])]),
      listAllRows<BoothRow>(CORE_TABLES.BOOTHS),
      listAllRows<AwardRow>(CORE_TABLES.AWARDS),
      listAllRows<UserRow>(CORE_TABLES.USERS),
    ]);

    const boothMap = new Map(booths.map((b) => [b.$id, b]));
    const awardMap = new Map(awards.map((a) => [a.$id, a]));
    const userMap = new Map(users.map((u) => [u.$id, u]));
    const voidedStubIds = new Set(voidedStubs.map((stub) => stub.$id));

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
      'Counted',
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
        scanner?.fullName || 'Removed account',
        voidedStubIds.has(v.ticketStubId) ? 'No, card voided' : 'Yes',
      ];
    });

    const csvContent = buildCsv(headerRow, rows);

    return new Response(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="itechtivity-2027-vote-audit-trail-${timestamp}.csv"`,
      },
    });
  }

  if (type === 'registrations') {
    const [transactions, users, voidedCards] = await Promise.all([
      listAllRows<RegistrationTransactionRow>(CORE_TABLES.REGISTRATION_TRANSACTIONS, [
        Query.orderDesc('$createdAt'),
      ]),
      listAllRows<UserRow>(CORE_TABLES.USERS),
      listAllRows<BingoCardRow>(CORE_TABLES.BINGO_CARDS, [
        Query.equal('status', CardStatus.VOID),
        Query.isNotNull('transactionId'),
      ]),
    ]);

    const userMap = new Map(users.map((u) => [u.$id, u]));
    const refundsBySale = sumRefundsBySale(voidedCards);
    const listSerials = (saleId: string, isIncluded: (card: BingoCardRow) => boolean) =>
      (voidedCardsBySale.get(saleId) ?? []).filter(isIncluded).map((card) => card.cardSerial).sort().join(', ');
    const voidedCardsBySale = new Map<string, BingoCardRow[]>();
    for (const card of voidedCards) {
      if (!card.transactionId) continue;
      voidedCardsBySale.set(card.transactionId, [...(voidedCardsBySale.get(card.transactionId) ?? []), card]);
    }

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
      'Payment Method',
      'Amount Paid (PHP)',
      'Voided Card Serials',
      'Refunded Card Serials',
      'Amount Refunded (PHP)',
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
        formatPaymentMethod(t.paymentMethod),
        t.amountPaid ?? 'Not recorded',
        listSerials(t.$id, () => true),
        listSerials(t.$id, (card) => Boolean(card.refundedAmount)),
        refundsBySale.get(t.$id) ?? 0,
      ];
    });

    const csvContent = buildCsv(headerRow, rows);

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
      'Timestamp (UTC)',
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
    );

    const csvContent = buildCsv(headerRow, rows);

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
