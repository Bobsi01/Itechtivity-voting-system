import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
  type AwardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type EventConfigRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';

async function buildDetailedBoothTally(boothId: string, awardsMap: Map<string, AwardRow>) {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  let booth: BoothRow | null = null;
  try {
    booth = await tablesDB.getRow<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      rowId: boothId,
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
    return null;
  }

  const [tallies, recentVotesResult] = await Promise.all([
    listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [
      Query.equal('boothId', boothId),
    ]),
    tablesDB.listRows<VoteRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.VOTES,
      queries: [
        Query.equal('boothId', boothId),
        Query.orderDesc('scannedAt'),
        Query.limit(100),
      ],
    }),
  ]);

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

  return {
    id: booth.$id,
    code: booth.code,
    projectTitle: booth.projectTitle,
    capstoneCategory: booth.capstoneCategory,
    tableNumber: booth.tableNumber,
    logoUrl: booth.logoUrl,
    totalVotes,
    awardTallies,
    recentScans: recentVotesResult.rows.map((v) => {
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

  const [configResult, awards] = await Promise.all([
    tablesDB.listRows<EventConfigRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      queries: [Query.limit(1)],
    }),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.orderAsc('slotNumber')]),
  ]);

  const isVotingOpen = configResult.rows[0]?.isVotingOpen ?? false;
  const awardsMap = new Map(awards.map((a) => [a.$id, a]));

  // If Exhibitor, scope query strictly to their assigned booth only
  if (session.role === 'EXHIBITOR') {
    if (!session.boothId) {
      return NextResponse.json({ success: false, error: 'NO_BOOTH_ASSIGNED' }, { status: 400 });
    }

    const detailedBooth = await buildDetailedBoothTally(session.boothId, awardsMap);
    if (!detailedBooth) {
      return NextResponse.json({ success: false, error: 'BOOTH_NOT_FOUND' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      scoped: true,
      isVotingOpen,
      booth: detailedBooth,
    });
  }

  // SEC-08: Explicit authorization guard. Restrict all-booths telemetry strictly to ADMIN and PRODUCTION.
  if (session.role !== 'ADMIN' && session.role !== 'PRODUCTION') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const requestedBoothId = searchParams.get('boothId');

  const [booths, allTallies] = await Promise.all([
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')]),
    listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES),
  ]);

  const boothTotals = new Map<string, number>();
  for (const tally of allTallies) {
    boothTotals.set(tally.boothId, (boothTotals.get(tally.boothId) || 0) + tally.voteCount);
  }

  const targetBoothId = requestedBoothId || booths[0]?.$id;
  const activeBoothDetail = targetBoothId
    ? await buildDetailedBoothTally(targetBoothId, awardsMap)
    : null;

  return NextResponse.json({
    success: true,
    scoped: false,
    isVotingOpen,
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
