import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
  readEventConfigRow,
  type AwardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { getAwardsCached } from '@/lib/cache/reference-data';
import { dropVoidedVotes } from '@/lib/cards/voided-votes';

const BoothIdSchema = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/);

// Only the columns the scanner's recent-scan list shows; the vote rows also hold card serials
// and staff IDs that this screen never displays.
const RECENT_VOTE_COLUMNS = ['$id', '$createdAt', 'stubSerial', 'awardId', 'awardTitle', 'scannedAt'];

async function readBooth(boothId: string): Promise<BoothRow | null> {

  try {
    return await getTablesDB().getRow<BoothRow>({
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.BOOTHS,
      rowId: boothId,
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Loads one booth's tally and recent scans. The booth row, its tallies and its recent votes
 * are independent reads, so they run together; awards come from the shared memo.
 */
async function buildDetailedBoothTally(boothId: string) {

  const [booth, tallies, recentVotesResult, awards] = await Promise.all([
    readBooth(boothId),
    listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [Query.equal('boothId', boothId)]),
    getTablesDB().listRows<VoteRow>({
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.VOTES,
      queries: [
        Query.equal('boothId', boothId),
        Query.orderDesc('scannedAt'),
        Query.limit(100),
        Query.select(RECENT_VOTE_COLUMNS),
      ],
      total: false,
    }),
    getAwardsCached(),
  ]);

  if (!booth) {
    return null;
  }

  const awardsMap = new Map<string, AwardRow>(awards.map((award) => [award.$id, award]));
  let totalVotes = 0;
  const awardTallies: Array<{ awardTitle: string; slotNumber: number; count: number }> = [];

  for (const tally of tallies) {
    totalVotes += tally.voteCount;
    if (tally.voteCount > 0) {
      const award = awardsMap.get(tally.awardId);
      awardTallies.push({
        awardTitle: award?.title || 'Unknown Award',
        slotNumber: award?.slotNumber ?? 0,
        count: tally.voteCount,
      });
    }
  }

  awardTallies.sort((a, b) => a.slotNumber - b.slotNumber);
  // Votes of voided cards are out of the tallies, so they leave the history too.
  const countedVotes = await dropVoidedVotes(recentVotesResult.rows);

  return {
    id: booth.$id,
    code: booth.code,
    projectTitle: booth.projectTitle,
    capstoneCategory: booth.capstoneCategory,
    tableNumber: booth.tableNumber,
    logoUrl: booth.logoUrl,
    totalVotes,
    awardTallies,
    recentScans: countedVotes.map((v) => {
      const award = awardsMap.get(v.awardId);
      return {
        stubSerial: v.stubSerial || 'N/A',
        slotNumber: award?.slotNumber ?? 0,
        awardTitle: v.awardTitle || award?.title || 'Unknown Award',
        scannedAt: v.scannedAt || v.$createdAt,
      };
    }),
  };
}

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  // If Exhibitor, scope query strictly to their assigned booth only
  if (session.role === 'EXHIBITOR') {
    if (!session.boothId) {
      return NextResponse.json({ success: false, error: 'NO_BOOTH_ASSIGNED' }, { status: 400 });
    }

    const [eventConfig, detailedBooth] = await Promise.all([
      readEventConfigRow(tablesDB, databaseId),
      buildDetailedBoothTally(session.boothId),
    ]);
    if (!detailedBooth) {
      return NextResponse.json({ success: false, error: 'BOOTH_NOT_FOUND' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      scoped: true,
      isVotingOpen: eventConfig?.isVotingOpen ?? false,
      booth: detailedBooth,
    });
  }

  // SEC-08: Explicit authorization guard. Restrict all-booths telemetry strictly to ADMIN and PRODUCTION.
  if (session.role !== 'ADMIN' && session.role !== 'PRODUCTION') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const rawBoothId = searchParams.get('boothId');
  const parsedBoothId = rawBoothId ? BoothIdSchema.safeParse(rawBoothId) : null;
  if (parsedBoothId && !parsedBoothId.success) {
    return NextResponse.json({ success: false, error: 'INVALID_BOOTH_ID' }, { status: 400 });
  }
  const requestedBoothId = parsedBoothId?.data ?? null;

  const [eventConfig, booths, allTallies, requestedBoothDetail] = await Promise.all([
    readEventConfigRow(tablesDB, databaseId),
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')]),
    listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [Query.select(['$id', 'boothId', 'voteCount'])]),
    requestedBoothId ? buildDetailedBoothTally(requestedBoothId) : Promise.resolve(null),
  ]);

  const boothTotals = new Map<string, number>();
  for (const tally of allTallies) {
    boothTotals.set(tally.boothId, (boothTotals.get(tally.boothId) || 0) + tally.voteCount);
  }

  // Without an explicit booth the first booth by code is shown, which needs the booth list first.
  const activeBoothDetail = requestedBoothId
    ? requestedBoothDetail
    : booths[0]
      ? await buildDetailedBoothTally(booths[0].$id)
      : null;

  return NextResponse.json({
    success: true,
    scoped: false,
    isVotingOpen: eventConfig?.isVotingOpen ?? false,
    booth: activeBoothDetail,
    booths: booths.map((b) => ({
      id: b.$id,
      code: b.code,
      projectTitle: b.projectTitle,
      capstoneCategory: b.capstoneCategory,
      tableNumber: b.tableNumber,
      logoUrl: b.logoUrl,
      totalVotes: boothTotals.get(b.$id) || 0,
    })),
  });
}
