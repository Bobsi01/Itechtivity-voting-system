import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  readEventConfigRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type DemographicStatRow,
  type RegistrationTransactionRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { getAwardsCached } from '@/lib/cache/reference-data';
import { formatProgramYearSection } from '@/lib/utils/format';

export async function GET() {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    const [
      config,
      totalCardsResult,
      activatedCardsResult,
      voidedSoldCardsResult,
      demographicsRaw,
      awards,
      booths,
      tallies,
      recentTransactionsResult,
    ] = await Promise.all([
      readEventConfigRow(tablesDB, databaseId),
      tablesDB.listRows<BingoCardRow>({
        databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        queries: [Query.limit(1)],
      }),
      tablesDB.listRows<BingoCardRow>({
        databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        queries: [Query.equal('status', 'ACTIVATED'), Query.limit(1)],
      }),
      // Attendance keeps these cards while "Cards sold" leaves them out
      tablesDB.listRows<BingoCardRow>({
        databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        queries: [Query.equal('status', 'VOID'), Query.isNotNull('transactionId'), Query.limit(1)],
      }),
      listAllRows<DemographicStatRow>(CORE_TABLES.DEMOGRAPHIC_STATS),
      getAwardsCached(),
      listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')]),
      listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [Query.select(['$id', 'boothId', 'awardId', 'voteCount'])]),
      tablesDB.listRows<RegistrationTransactionRow>({
        total: false,
        databaseId,
        tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
        queries: [Query.orderDesc('$createdAt'), Query.limit(12)],
      }),
    ]);

    const totalCards = totalCardsResult.total;
    const activatedCards = activatedCardsResult.total;

    const demographics = demographicsRaw.map((d) => ({
      buyerType: d.buyerType,
      cardsBought: d.cardsSold,
      transactionsCount: d.transactionCount,
    }));

    let totalVotes = 0;
    const awardVoteCounts = new Map<string, number>();
    const boothVoteTotals = new Map<string, number>();
    const boothAwardCountsMap = new Map<string, Record<string, number>>();

    for (const tally of tallies) {
      totalVotes += tally.voteCount;
      awardVoteCounts.set(
        tally.awardId,
        (awardVoteCounts.get(tally.awardId) || 0) + tally.voteCount
      );
      boothVoteTotals.set(
        tally.boothId,
        (boothVoteTotals.get(tally.boothId) || 0) + tally.voteCount
      );

      let boothCounts = boothAwardCountsMap.get(tally.boothId);
      if (!boothCounts) {
        boothCounts = {};
        boothAwardCountsMap.set(tally.boothId, boothCounts);
      }
      boothCounts[tally.awardId] = (boothCounts[tally.awardId] || 0) + tally.voteCount;
    }

    const leaderboard = booths
      .map((booth) => ({
        boothId: booth.$id,
        code: booth.code,
        projectTitle: booth.projectTitle,
        category: booth.capstoneCategory,
        tableNumber: booth.tableNumber,
        teamMembers: booth.teamMembers,
        totalVotes: boothVoteTotals.get(booth.$id) || 0,
        awardCounts: boothAwardCountsMap.get(booth.$id) || {},
      }))
      .sort((a, b) => b.totalVotes - a.totalVotes);

    const formattedLogs = recentTransactionsResult.rows.map((tx) => ({
      id: tx.$id,
      buyerName: tx.buyerName,
      buyerType: tx.buyerType,
      studentNumber: tx.studentNumber,
      program: tx.program,
      yearAndSection: tx.yearAndSection,
      classFormat: formatProgramYearSection(tx.program, tx.yearAndSection),
      affiliation: tx.affiliation,
      quantityBought: tx.quantityBought,
      createdAt: tx.$createdAt,
    }));

    return NextResponse.json({
      success: true,
      config: {
        eventName: config?.eventName ?? 'Itechtivity 2027',
        isAwardsLocked: config?.isAwardsLocked ?? false,
        isVotingOpen: config?.isVotingOpen ?? true,
        maxAwards: config?.maxAwards ?? 6,
        // Included so the dashboard does not need a second request to /api/admin/config.
        isRegistrationOpen: config?.isRegistrationOpen ?? true,
      },
      counts: {
        totalCards,
        activatedCards,
        totalVotes,
        voidedSoldCards: voidedSoldCardsResult.total,
      },
      demographics,
      leaderboard,
      recentRegistrations: formattedLogs,
      awards: awards.map((a) => ({
        id: a.$id,
        slotNumber: a.slotNumber,
        title: a.title,
        description: a.description,
        voteCount: awardVoteCounts.get(a.$id) || 0,
      })),
    });
  } catch (error) {
    console.error('Admin stats aggregation error:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_FETCH_ADMIN_STATS' },
      { status: 500 }
    );
  }
}
