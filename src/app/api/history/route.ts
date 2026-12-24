import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  type AuditLogRow,
  type AwardRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type PdfBatchRow,
  type RegistrationTransactionRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { getAwardsCached } from '@/lib/cache/reference-data';
import { dropVoidedVotes } from '@/lib/cards/voided-votes';

async function getBatchSerialRange(batchId: string): Promise<string> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const [firstResult, lastResult] = await Promise.all([
    tablesDB.listRows<BingoCardRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [
        Query.equal('pdfBatchId', batchId),
        Query.orderAsc('cardSerial'),
        Query.limit(1),
      ],
    }),
    tablesDB.listRows<BingoCardRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [
        Query.equal('pdfBatchId', batchId),
        Query.orderDesc('cardSerial'),
        Query.limit(1),
      ],
    }),
  ]);

  const firstSerial = firstResult.rows[0]?.cardSerial;
  const lastSerial = lastResult.rows[0]?.cardSerial;

  return firstSerial && lastSerial ? `${firstSerial} - ${lastSerial}` : 'N/A';
}

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED' },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const parsedSearch = z.string().trim().max(200).safeParse(searchParams.get('search') || '');
  if (!parsedSearch.success) {
    return NextResponse.json({ success: false, error: 'INVALID_HISTORY_QUERY' }, { status: 400 });
  }
  const search = parsedSearch.data;

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  try {
    if (session.role === 'REGISTRATION') {
      const filterQueries: string[] = [Query.equal('processedByUserId', session.userId)];

      if (search) {
        filterQueries.push(
          Query.or([
            Query.contains('buyerName', search),
            Query.contains('studentNumber', search),
            Query.contains('program', search),
            Query.contains('affiliation', search),
            Query.contains('cardSerialsText', search),
          ])
        );
      }

      // The list shows the newest 100 sales; the totals still cover every sale, but read only the
      // quantity column, so a long shift no longer re-downloads every buyer's details on each poll.
      const [displayPage, quantityRows] = await Promise.all([
        tablesDB.listRows<RegistrationTransactionRow>({
          databaseId,
          tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
          queries: [...filterQueries, Query.orderDesc('$createdAt'), Query.limit(100)],
          total: false,
        }),
        listAllRows<RegistrationTransactionRow>(CORE_TABLES.REGISTRATION_TRANSACTIONS, [
          ...filterQueries,
          Query.select(['$id', 'quantityBought']),
        ]),
      ]);

      const totalCardsBound = quantityRows.reduce((acc, tx) => acc + tx.quantityBought, 0);
      const totalCashRevenue = totalCardsBound * 50;
      const displayedTransactions = displayPage.rows;

      return NextResponse.json({
        success: true,
        role: 'REGISTRATION',
        history: displayedTransactions.map((tx) => ({
          id: tx.$id,
          createdAt: tx.$createdAt,
          buyerName: tx.buyerName,
          buyerType: tx.buyerType,
          studentNumber: tx.studentNumber,
          program: tx.program,
          yearAndSection: tx.yearAndSection,
          affiliation: tx.affiliation,
          quantityBought: tx.quantityBought,
          amountDue: tx.quantityBought * 50,
          cardSerials: tx.cardSerialsText
            ? tx.cardSerialsText.split(/[\s,;]+/).filter(Boolean)
            : [],
        })),
        stats: {
          totalTransactions: quantityRows.length,
          totalCardsBound,
          totalCashRevenue,
        },
      });
    }

    if (session.role === 'EXHIBITOR') {
      if (!session.boothId) {
        return NextResponse.json(
          { success: false, error: 'NO_BOOTH_ASSOCIATED_WITH_ACCOUNT' },
          { status: 400 }
        );
      }

      const voteFilterQueries: string[] = [Query.equal('boothId', session.boothId)];
      if (search) {
        voteFilterQueries.push(
          Query.or([
            Query.contains('stubSerial', search),
            Query.contains('awardTitle', search),
            Query.contains('cardSerial', search),
          ])
        );
      }

      const awards = await getAwardsCached();
      const awardMap = new Map(awards.map((a) => [a.$id, a]));

      let displayedVotes: VoteRow[] = [];
      let totalVotesScanned = 0;
      const awardCounts: Record<string, number> = {};

      if (search) {
        const allMatchingVotes = await listAllRows<VoteRow>(CORE_TABLES.VOTES, [
          ...voteFilterQueries,
          Query.orderDesc('scannedAt'),
        ]);
        const countedVotes = await dropVoidedVotes(allMatchingVotes);
        displayedVotes = countedVotes.slice(0, 200);
        totalVotesScanned = countedVotes.length;

        for (const v of countedVotes) {
          const title = v.awardTitle || awardMap.get(v.awardId)?.title || 'Unknown Award';
          awardCounts[title] = (awardCounts[title] || 0) + 1;
        }
      } else {
        const [firstPage, tallies] = await Promise.all([
          tablesDB.listRows<VoteRow>({
            total: false,
            databaseId,
            tableId: CORE_TABLES.VOTES,
            queries: [...voteFilterQueries, Query.orderDesc('scannedAt'), Query.limit(100)],
          }),
          listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [
            Query.equal('boothId', session.boothId),
          ]),
        ]);

        displayedVotes = [...firstPage.rows];
        if (firstPage.rows.length === 100) {
          const secondPage = await tablesDB.listRows<VoteRow>({
            total: false,
            databaseId,
            tableId: CORE_TABLES.VOTES,
            queries: [
              ...voteFilterQueries,
              Query.orderDesc('scannedAt'),
              Query.limit(100),
              Query.cursorAfter(firstPage.rows[firstPage.rows.length - 1].$id),
            ],
          });
          displayedVotes.push(...secondPage.rows);
        }
        displayedVotes = await dropVoidedVotes(displayedVotes);

        for (const tally of tallies) {
          if (tally.voteCount > 0) {
            totalVotesScanned += tally.voteCount;
            const title = awardMap.get(tally.awardId)?.title || 'Unknown Award';
            awardCounts[title] = (awardCounts[title] || 0) + tally.voteCount;
          }
        }
      }

      return NextResponse.json({
        success: true,
        role: 'EXHIBITOR',
        history: displayedVotes.map((v) => {
          const award = awardMap.get(v.awardId);
          return {
            id: v.$id,
            scannedAt: v.scannedAt || v.$createdAt,
            stubSerial: v.stubSerial || 'N/A',
            cardSerial: v.cardSerial || 'N/A',
            slotNumber: award?.slotNumber ?? 0,
            awardTitle: v.awardTitle || award?.title || 'Unknown Award',
          };
        }),
        stats: {
          totalVotesScanned,
          awardCounts,
        },
      });
    }

    if (session.role === 'PRODUCTION') {
      const batchQueries: string[] = [Query.orderDesc('batchNumber')];
      if (search) {
        batchQueries.push(Query.contains('fileName', search));
      }

      const allBatches = await listAllRows<PdfBatchRow>(
        CORE_TABLES.PDF_BATCHES,
        batchQueries
      );

      const totalCards = allBatches.reduce((acc, b) => acc + b.totalCards, 0);
      const totalSheets = allBatches.reduce((acc, b) => acc + b.totalSheets, 0);
      const displayedBatches = allBatches.slice(0, 100);

      const serialRanges = await Promise.all(
        displayedBatches.map((b) => getBatchSerialRange(b.$id))
      );

      return NextResponse.json({
        success: true,
        role: 'PRODUCTION',
        history: displayedBatches.map((b, index) => ({
          id: b.$id,
          batchNumber: b.batchNumber,
          fileName: b.fileName,
          fileSize: b.fileSize,
          totalCards: b.totalCards,
          totalSheets: b.totalSheets,
          status: b.status,
          serialRange: serialRanges[index] || 'N/A',
          createdAt: b.$createdAt,
        })),
        stats: {
          totalBatches: allBatches.length,
          totalCards,
          totalSheets,
        },
      });
    }

    if (session.role === 'ADMIN') {
      const logsResult = await tablesDB.listRows<AuditLogRow>({
        total: false,
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        queries: [Query.orderDesc('$createdAt'), Query.limit(50)],
      });

      return NextResponse.json({
        success: true,
        role: 'ADMIN',
        history: logsResult.rows.map((log) => ({
          id: log.$id,
          action: log.action,
          resource: log.resource,
          summary: log.summary || log.action,
          actorName: log.actorName,
          actorRole: log.actorRole,
          createdAt: log.$createdAt,
        })),
      });
    }

    return NextResponse.json(
      { success: false, error: 'FORBIDDEN_ROLE' },
      { status: 403 }
    );
  } catch (error) {
    console.error('History API error:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_FETCH_HISTORY' },
      { status: 500 }
    );
  }
}
