import fs from 'node:fs';
import path from 'node:path';
import {
  AppwriteException,
  Client,
  ID,
  Models,
  Operator,
  Query,
  Sites,
  TablesDB,
  TablesDBIndexType,
} from 'node-appwrite';

interface ErrorDetails {
  code: number | null;
  type: string;
  message: string;
}

interface ProbeRow extends Models.Row {
  label?: string;
  groupKey?: string;
  counter?: number;
  code?: string | null;
  mapSlot?: string | null;
  refId?: string;
}

const REQUIRED_ENV_KEYS = [
  'APPWRITE_ENDPOINT',
  'APPWRITE_PROJECT_ID',
  'APPWRITE_API_KEY',
] as const;

const SITE_ID = 'itechtivity-2027-site';
const SCHEMA_POLL_INTERVAL_MS = 300;
const SCHEMA_POLL_MAX_ATTEMPTS = 40;

function loadDotEnv(): void {

  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    return;
  }

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    const equalsIndex = trimmed.indexOf('=');
    if (!trimmed || trimmed.startsWith('#') || equalsIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, equalsIndex).trim();
    const value = trimmed.slice(equalsIndex + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function formatError(error: unknown): ErrorDetails {

  if (error instanceof AppwriteException) {
    return {
      code: error.code ?? null,
      type: error.type || 'unknown_appwrite_type',
      message: error.message,
    };
  }

  if (error instanceof Error) {
    return {
      code: null,
      type: error.name,
      message: error.message,
    };
  }

  return {
    code: null,
    type: 'unknown_error',
    message: String(error),
  };
}

function delay(ms: number): Promise<void> {

  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForTableSchemaReady(
  tablesDb: TablesDB,
  databaseId: string,
  tableId: string
): Promise<void> {

  for (let attempt = 0; attempt < SCHEMA_POLL_MAX_ATTEMPTS; attempt += 1) {
    const table = await tablesDb.getTable({ databaseId, tableId });
    const columnsReady = table.columns.every((col) => {
      const status = (col as { status?: string }).status;
      return !status || status === 'available';
    });
    const indexesReady = table.indexes.every((idx) => {
      return !idx.status || idx.status === 'available';
    });

    if (columnsReady && indexesReady) {
      return;
    }

    await delay(SCHEMA_POLL_INTERVAL_MS);
  }

  throw new Error(`Timed out waiting for table ${tableId} schema to become available`);
}

async function probeTransactionsAndOcc(
  tablesDb: TablesDB,
  databaseId: string
): Promise<void> {

  console.log('\n=== [1] TablesDB Transactions & OCC ===');
  const tableId = 'probe-tx';

  await tablesDb.createTable({
    databaseId,
    tableId,
    name: 'Probe Transactions',
    permissions: [],
    columns: [
      { key: 'label', type: 'string', size: 64, required: true },
      { key: 'counter', type: 'integer', required: false, default: 0 },
    ],
  });
  await waitForTableSchemaReady(tablesDb, databaseId, tableId);

  const txCommit = await tablesDb.createTransaction();
  const createdRowId = ID.unique();
  await tablesDb.createRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
    data: { label: 'initial', counter: 1 },
    transactionId: txCommit.$id,
  });
  await tablesDb.updateRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
    data: { label: 'updated-in-tx', counter: 2 },
    transactionId: txCommit.$id,
  });
  const committedTx = await tablesDb.updateTransaction({
    transactionId: txCommit.$id,
    commit: true,
  });
  const fetchedAfterCommit = await tablesDb.getRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
  });
  console.log('Basic commit:', {
    status: committedTx.status,
    operations: committedTx.operations,
    label: fetchedAfterCommit.label,
    counter: fetchedAfterCommit.counter,
  });

  const tx1 = await tablesDb.createTransaction();
  const tx2 = await tablesDb.createTransaction();

  await tablesDb.getRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
    transactionId: tx1.$id,
  });
  await tablesDb.updateRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
    data: { label: 'tx1-win', counter: 10 },
    transactionId: tx1.$id,
  });

  await tablesDb.getRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
    transactionId: tx2.$id,
  });
  await tablesDb.updateRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: createdRowId,
    data: { label: 'tx2-conflict', counter: 20 },
    transactionId: tx2.$id,
  });

  await tablesDb.updateTransaction({ transactionId: tx1.$id, commit: true });

  try {
    await tablesDb.updateTransaction({ transactionId: tx2.$id, commit: true });
    console.log('OCC conflict test: UNEXPECTEDLY_SUCCEEDED');
  } catch (error) {
    console.log('OCC conflict error:', formatError(error));
    try {
      await tablesDb.updateTransaction({ transactionId: tx2.$id, rollback: true });
    } catch {
      // Ignore cleanup rollback error on an already conflicted transaction
    }
  }

  const txRollback = await tablesDb.createTransaction();
  const rolledBackRowId = ID.unique();
  await tablesDb.createRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: rolledBackRowId,
    data: { label: 'should-rollback', counter: 99 },
    transactionId: txRollback.$id,
  });
  const rolledBackTx = await tablesDb.updateTransaction({
    transactionId: txRollback.$id,
    rollback: true,
  });

  try {
    await tablesDb.getRow<ProbeRow>({
      databaseId,
      tableId,
      rowId: rolledBackRowId,
    });
    console.log('Rollback check: UNEXPECTEDLY_FOUND_ROW');
  } catch (error) {
    console.log('Rollback check:', {
      txStatus: rolledBackTx.status,
      getRowAfterRollback: formatError(error),
    });
  }
}

async function probeUniqueIndexesAndNulls(
  tablesDb: TablesDB,
  databaseId: string
): Promise<void> {

  console.log('\n=== [2] TablesDBIndexType.Unique & Nullable Unique ===');
  const tableId = 'probe-unique';

  await tablesDb.createTable({
    databaseId,
    tableId,
    name: 'Probe Unique Indexes',
    permissions: [],
    columns: [
      { key: 'code', type: 'string', size: 64, required: false },
      { key: 'mapSlot', type: 'string', size: 64, required: false },
    ],
  });
  await waitForTableSchemaReady(tablesDb, databaseId, tableId);

  await tablesDb.createIndex({
    databaseId,
    tableId,
    key: 'uniq_code',
    type: TablesDBIndexType.Unique,
    columns: ['code'],
  });
  await tablesDb.createIndex({
    databaseId,
    tableId,
    key: 'uniq_map_slot',
    type: TablesDBIndexType.Unique,
    columns: ['mapSlot'],
  });
  await waitForTableSchemaReady(tablesDb, databaseId, tableId);

  await tablesDb.createRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: ID.unique(),
    data: { code: 'DUP-001', mapSlot: 'slot-1' },
  });

  try {
    await tablesDb.createRow<ProbeRow>({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: { code: 'DUP-001', mapSlot: 'slot-2' },
    });
    console.log('Duplicate unique string: UNEXPECTEDLY_SUCCEEDED');
  } catch (error) {
    console.log('Duplicate unique string error:', formatError(error));
  }

  await tablesDb.createRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: ID.unique(),
    data: { code: 'NULL-TEST-1', mapSlot: null },
  });

  try {
    await tablesDb.createRow<ProbeRow>({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: { code: 'NULL-TEST-2', mapSlot: null },
    });
    console.log('Second null on Unique column: ALLOWED (multiple nulls permitted)');
  } catch (error) {
    console.log('Second null on Unique column: REJECTED', formatError(error));
  }
}

async function probeBulkOpsAndIncrements(
  tablesDb: TablesDB,
  databaseId: string
): Promise<string> {

  console.log('\n=== [3] Bulk Ops, Operator.increment & Tx Limits ===');
  const tableId = 'probe-bulk';

  await tablesDb.createTable({
    databaseId,
    tableId,
    name: 'Probe Bulk Operations',
    permissions: [],
    columns: [
      { key: 'label', type: 'string', size: 64, required: true },
      { key: 'groupKey', type: 'string', size: 32, required: true },
      { key: 'counter', type: 'integer', required: false, default: 0 },
    ],
  });
  await waitForTableSchemaReady(tablesDb, databaseId, tableId);

  const createdBulk = await tablesDb.createRows<ProbeRow>({
    databaseId,
    tableId,
    rows: [
      { $id: 'bulk-1', label: 'Row 1', groupKey: 'alpha', counter: 10 },
      { $id: 'bulk-2', label: 'Row 2', groupKey: 'alpha', counter: 20 },
      { $id: 'bulk-3', label: 'Row 3', groupKey: 'beta', counter: 5 },
    ],
  });
  console.log('createRows outside tx:', {
    total: createdBulk.total,
    returnedCount: createdBulk.rows.length,
  });

  try {
    const updatedBulk = await tablesDb.updateRows<ProbeRow>({
      databaseId,
      tableId,
      data: { counter: Operator.increment(1) },
      queries: [Query.equal('groupKey', 'alpha')],
    });
    console.log('updateRows with Operator.increment(1):', {
      total: updatedBulk.total,
      returnedCount: updatedBulk.rows.length,
      counters: updatedBulk.rows.map((row) => ({ id: row.$id, counter: row.counter })),
    });
  } catch (error) {
    console.log('updateRows with Operator.increment(1) error:', formatError(error));
  }

  const txInc = await tablesDb.createTransaction();
  await tablesDb.incrementRowColumn<ProbeRow>({
    databaseId,
    tableId,
    rowId: 'bulk-3',
    column: 'counter',
    value: 7,
    transactionId: txInc.$id,
  });
  await tablesDb.updateTransaction({ transactionId: txInc.$id, commit: true });
  const rowAfterInc = await tablesDb.getRow<ProbeRow>({
    databaseId,
    tableId,
    rowId: 'bulk-3',
  });
  console.log('incrementRowColumn inside tx:', {
    rowId: rowAfterInc.$id,
    counterAfterPlus7: rowAfterInc.counter,
  });

  const txBatch100 = await tablesDb.createTransaction();
  const batch100Rows = Array.from({ length: 100 }, (_, index) => ({
    $id: ID.unique(),
    label: `Batch100-${index}`,
    groupKey: 'batch-100',
    counter: 1,
  }));
  const staged100 = await tablesDb.createRows<ProbeRow>({
    databaseId,
    tableId,
    rows: batch100Rows,
    transactionId: txBatch100.$id,
  });
  const committed100 = await tablesDb.updateTransaction({
    transactionId: txBatch100.$id,
    commit: true,
  });
  console.log('createRows(100) inside tx:', {
    stagedReturned: staged100.rows.length,
    txStatus: committed100.status,
    txOperations: committed100.operations,
  });

  const txLimitProbe = await tablesDb.createTransaction();
  try {
    const oversizedRows = Array.from({ length: 1001 }, (_, index) => ({
      $id: ID.unique(),
      label: `Over-${index}`,
      groupKey: 'limit-test',
      counter: 1,
    }));
    await tablesDb.createRows<ProbeRow>({
      databaseId,
      tableId,
      rows: oversizedRows,
      transactionId: txLimitProbe.$id,
    });
    await tablesDb.updateTransaction({ transactionId: txLimitProbe.$id, commit: true });
    console.log('createRows(1001) inside tx: SUCCEEDED');
  } catch (error) {
    console.log('createRows(1001) inside tx error:', formatError(error));
    try {
      await tablesDb.updateTransaction({ transactionId: txLimitProbe.$id, rollback: true });
    } catch {
      // Ignore rollback error if staging failed
    }
  }

  return tableId;
}

async function probeAggregateAndJoinQueries(
  tablesDb: TablesDB,
  databaseId: string,
  bulkTableId: string
): Promise<void> {

  console.log('\n=== [4] Query.groupBy / Query.count / Query.sum / Query.join ===');

  try {
    const grouped = await tablesDb.listRows<ProbeRow>({
      databaseId,
      tableId: bulkTableId,
      queries: [
        Query.groupBy(['groupKey']),
        Query.count('$id', 'rowCount'),
        Query.sum('counter', 'totalCounter'),
      ],
    });
    console.log('Query.groupBy + count + sum result:', {
      total: grouped.total,
      rows: grouped.rows,
    });
  } catch (error) {
    console.log('Query.groupBy + count + sum error:', formatError(error));
  }

  const refTableId = 'probe-ref';
  await tablesDb.createTable({
    databaseId,
    tableId: refTableId,
    name: 'Probe Join Ref',
    permissions: [],
    columns: [
      { key: 'refId', type: 'string', size: 32, required: true },
      { key: 'label', type: 'string', size: 64, required: true },
    ],
  });
  await waitForTableSchemaReady(tablesDb, databaseId, refTableId);

  await tablesDb.createRow<ProbeRow>({
    databaseId,
    tableId: refTableId,
    rowId: 'ref-alpha',
    data: { refId: 'alpha', label: 'Alpha Group Label' },
  });

  try {
    const joined = await tablesDb.listRows<ProbeRow>({
      databaseId,
      tableId: bulkTableId,
      queries: [
        Query.join(refTableId, 'groupKey', 'refId'),
        Query.limit(2),
      ],
    });
    console.log('Query.join result:', {
      total: joined.total,
      sampleRow: joined.rows[0] ?? null,
    });
  } catch (error) {
    console.log('Query.join error:', formatError(error));
  }
}

async function probeSitesScopes(client: Client): Promise<void> {

  console.log('\n=== [5] Appwrite Sites API Scope Check ===');
  const sites = new Sites(client);

  try {
    const site = await sites.get({ siteId: SITE_ID });
    console.log('sites.get succeeded:', {
      siteId: site.$id,
      name: site.name,
      framework: site.framework,
      buildRuntime: site.buildRuntime,
      runtimeSpecification: site.runtimeSpecification,
    });
  } catch (error) {
    console.log('sites.get error:', formatError(error));
  }
}

async function runCapabilityProbe(): Promise<void> {

  loadDotEnv();

  const missingEnv = REQUIRED_ENV_KEYS.filter((key) => !process.env[key]);
  if (missingEnv.length > 0) {
    console.error('Missing required environment variables:', missingEnv);
    process.exitCode = 1;
    return;
  }

  const endpoint = process.env.APPWRITE_ENDPOINT as string;
  const projectId = process.env.APPWRITE_PROJECT_ID as string;
  const apiKey = process.env.APPWRITE_API_KEY as string;

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  const tablesDb = new TablesDB(client);
  const tempDatabaseId = `probe-tdb-${Date.now()}`;

  console.log(`Starting non-destructive TablesDB probe in database: ${tempDatabaseId}`);

  try {
    await tablesDb.create({
      databaseId: tempDatabaseId,
      name: `Probe TablesDB ${Date.now()}`,
      enabled: true,
    });

    await probeTransactionsAndOcc(tablesDb, tempDatabaseId);
    await probeUniqueIndexesAndNulls(tablesDb, tempDatabaseId);
    const bulkTableId = await probeBulkOpsAndIncrements(tablesDb, tempDatabaseId);
    await probeAggregateAndJoinQueries(tablesDb, tempDatabaseId, bulkTableId);
    await probeSitesScopes(client);
  } finally {
    try {
      await tablesDb.delete({ databaseId: tempDatabaseId });
      console.log(`\nCleanup: deleted temporary database ${tempDatabaseId}`);
    } catch (cleanupError) {
      console.error(`\nCleanup FAILED for ${tempDatabaseId}:`, formatError(cleanupError));
      process.exitCode = 1;
    }
  }
}

runCapabilityProbe().catch((error: unknown) => {
  console.error('Unhandled probe error:', formatError(error));
  process.exitCode = 1;
});
