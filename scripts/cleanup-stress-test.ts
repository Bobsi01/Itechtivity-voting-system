import 'dotenv/config';
import { Client, Query, Storage } from 'node-appwrite';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  REALTIME_TABLES,
  type AuditLogRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type CardActivationRow,
  type DemographicStatRow,
  type IdempotencyLogRow,
  type PdfBatchRow,
  type RegistrationTransactionRow,
  type SequenceCounterRow,
  type TicketStubRow,
  type VoteRow,
} from '../src/lib/db/tablesdb';

async function listAllFromDb(
  tablesDB: ReturnType<typeof getTablesDB>,
  databaseId: string,
  tableId: string
): Promise<string[]> {
  const ids: string[] = [];
  let cursorAfter: string | null = null;
  while (true) {
    const queries = [Query.limit(100)];
    if (cursorAfter) queries.push(Query.cursorAfter(cursorAfter));
    const res = await tablesDB.listRows({ databaseId, tableId, queries }).catch(() => ({ rows: [] }));
    if (!res.rows.length) break;
    for (const r of res.rows) ids.push(r.$id);
    if (res.rows.length < 100) break;
    cursorAfter = res.rows[res.rows.length - 1].$id;
  }
  return ids;
}

const EXECUTE = process.argv.includes('--execute');

async function deleteAllInBatches(
  tablesDB: ReturnType<typeof getTablesDB>,
  databaseId: string,
  tableId: string,
  rowIds: string[],
  label: string
) {
  console.log(`  [${label}] ${rowIds.length} rows`);
  if (!EXECUTE || rowIds.length === 0) return;

  for (let i = 0; i < rowIds.length; i += 20) {
    const chunk = rowIds.slice(i, i + 20);
    await Promise.all(
      chunk.map((rowId) =>
        tablesDB.deleteRow({ databaseId, tableId, rowId }).catch(() => undefined)
      )
    );
  }
}

async function main() {
  const tablesDB = getTablesDB();
  const coreDb = getCoreDatabaseId();
  const realtimeDb = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
  const bucketId = process.env.APPWRITE_STORAGE_BUCKET_ID || 'bingo-cards-pdf';

  const client = new Client()
    .setEndpoint(process.env.APPWRITE_ENDPOINT!)
    .setProject(process.env.APPWRITE_PROJECT_ID!)
    .setKey(process.env.APPWRITE_API_KEY!);
  const storage = new Storage(client);

  console.log(EXECUTE ? '=== EXECUTING PROD TEST DATA CLEANUP ===' : '=== DRY RUN: PROD TEST DATA INVENTORY ===');

  const [
    votes,
    stubs,
    cards,
    activations,
    transactions,
    idempotencyLogs,
    pdfBatches,
    auditLogs,
    tallies,
    demographics,
    counters,
  ] = await Promise.all([
    listAllRows<VoteRow>(CORE_TABLES.VOTES),
    listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS),
    listAllRows<BingoCardRow>(CORE_TABLES.BINGO_CARDS),
    listAllRows<CardActivationRow>(CORE_TABLES.CARD_ACTIVATIONS),
    listAllRows<RegistrationTransactionRow>(CORE_TABLES.REGISTRATION_TRANSACTIONS),
    listAllRows<IdempotencyLogRow>(CORE_TABLES.IDEMPOTENCY_LOGS),
    listAllRows<PdfBatchRow>(CORE_TABLES.PDF_BATCHES),
    listAllRows<AuditLogRow>(CORE_TABLES.AUDIT_LOGS),
    listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES),
    listAllRows<DemographicStatRow>(CORE_TABLES.DEMOGRAPHIC_STATS),
    listAllRows<SequenceCounterRow>(CORE_TABLES.SEQUENCE_COUNTERS),
  ]);

  const [rtVotes, rtBatches, rtSystem, rtLeaderboard] = await Promise.all([
    listAllFromDb(tablesDB, realtimeDb, REALTIME_TABLES.VOTES),
    listAllFromDb(tablesDB, realtimeDb, REALTIME_TABLES.PDF_BATCHES),
    listAllFromDb(tablesDB, realtimeDb, REALTIME_TABLES.SYSTEM_EVENTS),
    listAllFromDb(tablesDB, realtimeDb, REALTIME_TABLES.LEADERBOARD_CACHE),
  ]);

  const filesRes = await storage.listFiles({ bucketId, queries: [Query.limit(100)] }).catch(() => ({ files: [] }));

  console.log('\nCore transactional tables to wipe:');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.VOTES, votes.map((r) => r.$id), 'votes');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.TICKET_STUBS, stubs.map((r) => r.$id), 'ticket_stubs');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.CARD_ACTIVATIONS, activations.map((r) => r.$id), 'card_activations');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.BINGO_CARDS, cards.map((r) => r.$id), 'bingo_cards');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.REGISTRATION_TRANSACTIONS, transactions.map((r) => r.$id), 'registration_transactions');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.IDEMPOTENCY_LOGS, idempotencyLogs.map((r) => r.$id), 'idempotency_logs');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.PDF_BATCHES, pdfBatches.map((r) => r.$id), 'pdf_batches');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.AUDIT_LOGS, auditLogs.map((r) => r.$id), 'audit_logs');
  await deleteAllInBatches(tablesDB, coreDb, CORE_TABLES.BOOTH_AWARD_TALLIES, tallies.map((r) => r.$id), 'booth_award_tallies');

  console.log('\nAggregate counters to reset to 0:');
  console.log(`  [demographic_stats] ${demographics.length} rows -> count=0`);
  console.log(`  [sequence_counters] ${counters.length} rows -> lastNumber=0`);
  if (EXECUTE) {
    await Promise.all(
      demographics.map((d) =>
        tablesDB.updateRow({
          databaseId: coreDb,
          tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
          rowId: d.$id,
          data: { count: 0 },
        })
      )
    );
    await Promise.all(
      counters.map((c) =>
        tablesDB.updateRow({
          databaseId: coreDb,
          tableId: CORE_TABLES.SEQUENCE_COUNTERS,
          rowId: c.$id,
          data: { lastNumber: 0 },
        })
      )
    );
  }

  console.log('\nRealtime DB cache rows to wipe:');
  await deleteAllInBatches(tablesDB, realtimeDb, REALTIME_TABLES.VOTES, rtVotes, 'rt.votes');
  await deleteAllInBatches(tablesDB, realtimeDb, REALTIME_TABLES.PDF_BATCHES, rtBatches, 'rt.pdf_batches');
  await deleteAllInBatches(tablesDB, realtimeDb, REALTIME_TABLES.SYSTEM_EVENTS, rtSystem, 'rt.system_events');
  await deleteAllInBatches(tablesDB, realtimeDb, REALTIME_TABLES.LEADERBOARD_CACHE, rtLeaderboard, 'rt.leaderboard_cache');

  console.log(`\nStorage files in ${bucketId}: ${filesRes.files.length} files`);
  if (EXECUTE && filesRes.files.length > 0) {
    for (const f of filesRes.files) {
      await storage.deleteFile({ bucketId, fileId: f.$id }).catch(() => undefined);
    }
  }

  console.log(EXECUTE ? '\nCleanup complete.' : '\nDry run complete (no data modified).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
