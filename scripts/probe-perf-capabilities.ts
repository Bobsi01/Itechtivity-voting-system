// Non-destructive probe for the performance plan: works only inside a temporary database it
// creates and deletes. Run against an isolated project, never production:
//   npx tsx scripts/probe-perf-capabilities.ts
import { AppwriteException, Client, ID, Query, TablesDB } from 'node-appwrite';

interface ProbeResult {
  name: string;
  outcome: 'SUPPORTED' | 'NOT_SUPPORTED' | 'FAILED';
  detail: string;
}

const results: ProbeResult[] = [];

function describeError(error: unknown): string {

  if (error instanceof AppwriteException) return `${error.code} ${error.type}: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {

  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForColumns(tablesDB: TablesDB, databaseId: string, tableId: string): Promise<void> {

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const columns = await tablesDB.listColumns({ databaseId, tableId });
    const indexes = await tablesDB.listIndexes({ databaseId, tableId });
    const pending = [...columns.columns, ...indexes.indexes].some((item) => 'status' in item && item.status !== 'available');
    if (!pending) return;
    await delay(500);
  }
  throw new Error('Columns did not become available in time.');
}

async function createProbeTable(tablesDB: TablesDB, databaseId: string): Promise<string> {

  const tableId = 'probe_rows';
  await tablesDB.createTable({ databaseId, tableId, name: 'Probe rows' });
  await tablesDB.createStringColumn({ databaseId, tableId, key: 'label', size: 64, required: false });
  await tablesDB.createIntegerColumn({ databaseId, tableId, key: 'count', required: false, xdefault: 0 });
  await tablesDB.createStringColumn({ databaseId, tableId, key: 'status', size: 32, required: false });
  await waitForColumns(tablesDB, databaseId, tableId);
  return tableId;
}

async function probeCreateOperations(tablesDB: TablesDB, databaseId: string, tableId: string): Promise<void> {

  await tablesDB.createRow({ databaseId, tableId, rowId: 'existing', data: { label: 'existing', count: 1, status: 'ACTIVATED' } });

  // Happy path: create, update and increment staged in one call, then committed together.
  try {
    const tx = await tablesDB.createTransaction({ ttl: 60 });
    await tablesDB.createOperations({
      transactionId: tx.$id,
      operations: [
        { action: 'create', databaseId, tableId, rowId: 'created-in-batch', data: { label: 'batch', count: 0, status: 'NEW' } },
        { action: 'update', databaseId, tableId, rowId: 'existing', data: { status: 'REDEEMED' } },
        { action: 'increment', databaseId, tableId, rowId: 'existing', data: { column: 'count', value: 1 } },
      ],
    });
    await tablesDB.updateTransaction({ transactionId: tx.$id, commit: true });
    const created = await tablesDB.getRow({ databaseId, tableId, rowId: 'created-in-batch' });
    const existing = await tablesDB.getRow<{ $id: string; count: number; status: string } & import('node-appwrite').Models.Row>({ databaseId, tableId, rowId: 'existing' });
    const ok = created.$id === 'created-in-batch' && existing.status === 'REDEEMED' && existing.count === 2;
    results.push({
      name: 'createOperations create+update+increment',
      outcome: ok ? 'SUPPORTED' : 'FAILED',
      detail: `status=${existing.status} count=${existing.count}`,
    });
  } catch (error) {
    results.push({ name: 'createOperations create+update+increment', outcome: 'NOT_SUPPORTED', detail: describeError(error) });
  }

  // Atomicity: a duplicate $id in the batch must fail the commit and leave no other staged row behind.
  try {
    const tx = await tablesDB.createTransaction({ ttl: 60 });
    let failedAt = 'none';
    try {
      await tablesDB.createOperations({
        transactionId: tx.$id,
        operations: [
          { action: 'create', databaseId, tableId, rowId: 'should-not-exist', data: { label: 'orphan' } },
          { action: 'create', databaseId, tableId, rowId: 'existing', data: { label: 'duplicate' } },
        ],
      });
      await tablesDB.updateTransaction({ transactionId: tx.$id, commit: true });
    } catch (error) {
      failedAt = describeError(error);
      await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true }).catch(() => undefined);
    }
    let orphanExists = false;
    try {
      await tablesDB.getRow({ databaseId, tableId, rowId: 'should-not-exist' });
      orphanExists = true;
    } catch {
      orphanExists = false;
    }
    results.push({
      name: 'createOperations duplicate id is atomic',
      outcome: failedAt !== 'none' && !orphanExists ? 'SUPPORTED' : 'FAILED',
      detail: `failure=${failedAt} orphanExists=${orphanExists}`,
    });
  } catch (error) {
    results.push({ name: 'createOperations duplicate id is atomic', outcome: 'FAILED', detail: describeError(error) });
  }

  // Bulk shapes used by registration binds.
  try {
    const tx = await tablesDB.createTransaction({ ttl: 60 });
    await tablesDB.createOperations({
      transactionId: tx.$id,
      operations: [
        { action: 'bulkCreate', databaseId, tableId, data: [{ $id: 'bulk-a', label: 'bulk', status: 'NEW' }, { $id: 'bulk-b', label: 'bulk', status: 'NEW' }] },
      ],
    });
    await tablesDB.updateTransaction({ transactionId: tx.$id, commit: true });
    const tx2 = await tablesDB.createTransaction({ ttl: 60 });
    await tablesDB.createOperations({
      transactionId: tx2.$id,
      operations: [
        { action: 'bulkUpdate', databaseId, tableId, data: { queries: [Query.equal('label', 'bulk')], data: { status: 'ACTIVATED' } } },
      ],
    });
    await tablesDB.updateTransaction({ transactionId: tx2.$id, commit: true });
    const bulk = await tablesDB.listRows({ databaseId, tableId, queries: [Query.equal('label', 'bulk'), Query.equal('status', 'ACTIVATED')] });
    results.push({ name: 'createOperations bulkCreate+bulkUpdate', outcome: bulk.total === 2 ? 'SUPPORTED' : 'FAILED', detail: `activated=${bulk.total}` });
  } catch (error) {
    results.push({ name: 'createOperations bulkCreate+bulkUpdate', outcome: 'NOT_SUPPORTED', detail: describeError(error) });
  }
}

async function probeParallelStaging(tablesDB: TablesDB, databaseId: string, tableId: string): Promise<void> {

  try {
    const tx = await tablesDB.createTransaction({ ttl: 60 });
    await Promise.all([
      tablesDB.createRow({ databaseId, tableId, rowId: 'parallel-a', data: { label: 'parallel' }, transactionId: tx.$id }),
      tablesDB.createRow({ databaseId, tableId, rowId: 'parallel-b', data: { label: 'parallel' }, transactionId: tx.$id }),
      tablesDB.updateRow({ databaseId, tableId, rowId: 'existing', data: { status: 'PARALLEL' }, transactionId: tx.$id }),
    ]);
    await tablesDB.updateTransaction({ transactionId: tx.$id, commit: true });
    const rows = await tablesDB.listRows({ databaseId, tableId, queries: [Query.equal('label', 'parallel')] });
    results.push({ name: 'parallel staging in one transaction', outcome: rows.total === 2 ? 'SUPPORTED' : 'FAILED', detail: `rows=${rows.total}` });
  } catch (error) {
    results.push({ name: 'parallel staging in one transaction', outcome: 'NOT_SUPPORTED', detail: describeError(error) });
  }
}

async function probeListLimits(tablesDB: TablesDB, databaseId: string, tableId: string): Promise<void> {

  for (const limit of [500, 1000, 5000]) {
    try {
      await tablesDB.listRows({ databaseId, tableId, queries: [Query.limit(limit)], total: false });
      results.push({ name: `Query.limit(${limit})`, outcome: 'SUPPORTED', detail: '' });
    } catch (error) {
      results.push({ name: `Query.limit(${limit})`, outcome: 'NOT_SUPPORTED', detail: describeError(error) });
    }
  }
}

async function probeAggregates(tablesDB: TablesDB, databaseId: string, tableId: string): Promise<void> {

  try {
    const page = await tablesDB.listRows({ databaseId, tableId, queries: [Query.sum('count', 'countSum'), Query.count('$id', 'rowCount')], total: false });
    results.push({ name: 'Query.sum + Query.count', outcome: 'SUPPORTED', detail: JSON.stringify(page.rows[0] ?? {}) });
  } catch (error) {
    results.push({ name: 'Query.sum + Query.count', outcome: 'NOT_SUPPORTED', detail: describeError(error) });
  }
}

async function main(): Promise<void> {

  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const apiKey = process.env.APPWRITE_API_KEY;
  if (!endpoint || !projectId || !apiKey) {
    throw new Error('Set APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and APPWRITE_API_KEY for an isolated project.');
  }

  const tablesDB = new TablesDB(new Client().setEndpoint(endpoint).setProject(projectId).setKey(apiKey));
  const databaseId = `probe-perf-${Date.now()}`;
  console.log(`Probing ${endpoint} (project ${projectId}) in temporary database ${databaseId}`);

  await tablesDB.create({ databaseId, name: 'Performance probe', enabled: true });
  try {
    const tableId = await createProbeTable(tablesDB, databaseId);
    await probeCreateOperations(tablesDB, databaseId, tableId);
    await probeParallelStaging(tablesDB, databaseId, tableId);
    await probeListLimits(tablesDB, databaseId, tableId);
    await probeAggregates(tablesDB, databaseId, tableId);
  } finally {
    await tablesDB.delete({ databaseId });
    console.log(`Deleted temporary database ${databaseId}`);
  }

  for (const result of results) {
    console.log(`${result.outcome.padEnd(13)} ${result.name}${result.detail ? `  (${result.detail})` : ''}`);
  }
  void ID;
}

main().catch((error: unknown) => {
  console.error('Probe failed:', describeError(error));
  process.exitCode = 1;
});
