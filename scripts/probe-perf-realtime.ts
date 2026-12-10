// Non-destructive probe: checks `total: false`, Query.select with system columns and
// server-side Realtime query filters. Works only inside a temporary database it creates
// and deletes. Run against an isolated project, never production:
//   npx tsx scripts/probe-perf-realtime.ts
import { AppwriteException, Client as ServerClient, Permission, Query, Role, TablesDB } from 'node-appwrite';
import { Channel, Client as BrowserClient, Query as BrowserQuery } from 'appwrite';
import type { RealtimeResponseEvent } from 'appwrite';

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
    const pending = columns.columns.some((item) => 'status' in item && item.status !== 'available');
    if (!pending) return;
    await delay(500);
  }
  throw new Error('Columns did not become available in time.');
}

async function probeListShapes(tablesDB: TablesDB, databaseId: string, tableId: string): Promise<void> {

  try {
    const page = await tablesDB.listRows({ databaseId, tableId, queries: [Query.limit(10)], total: false });
    results.push({ name: 'listRows total: false', outcome: page.rows.length === 3 ? 'SUPPORTED' : 'FAILED', detail: `rows=${page.rows.length} total=${page.total}` });
  } catch (error) {
    results.push({ name: 'listRows total: false', outcome: 'NOT_SUPPORTED', detail: describeError(error) });
  }

  try {
    const page = await tablesDB.listRows({
      databaseId,
      tableId,
      queries: [Query.select(['$id', '$createdAt', 'boothId']), Query.limit(10)],
      total: false,
    });
    const row = page.rows[0] as Record<string, unknown> | undefined;
    const ok = !!row && typeof row.$id === 'string' && typeof row.$createdAt === 'string' && typeof row.boothId === 'string' && !('label' in row && row.label);
    results.push({ name: 'Query.select with system columns', outcome: ok ? 'SUPPORTED' : 'FAILED', detail: `keys=${row ? Object.keys(row).join(',') : 'none'}` });
  } catch (error) {
    results.push({ name: 'Query.select with system columns', outcome: 'NOT_SUPPORTED', detail: describeError(error) });
  }
}

async function probeRealtimeFilter(tablesDB: TablesDB, endpoint: string, projectId: string, databaseId: string, tableId: string): Promise<void> {

  // The web SDK's Realtime code reads browser globals; Node 22+ ships WebSocket natively.
  const memoryStore = new Map<string, string>();
  Object.assign(globalThis, {
    window: globalThis,
    localStorage: {
      getItem: (key: string) => memoryStore.get(key) ?? null,
      setItem: (key: string, value: string) => void memoryStore.set(key, value),
      removeItem: (key: string) => void memoryStore.delete(key),
    },
  });
  const browser = new BrowserClient().setEndpoint(endpoint).setProject(projectId);
  const channel = Channel.tablesdb(databaseId).table(tableId).row().toString();
  const filtered: string[] = [];
  const unfiltered: string[] = [];

  const readBooth = (response: RealtimeResponseEvent<unknown>): string => String((response.payload as { boothId?: unknown }).boothId);
  const unsubFiltered = browser.subscribe(channel, (response) => filtered.push(readBooth(response)), [BrowserQuery.equal('boothId', 'booth-a')]);
  const unsubAll = browser.subscribe(channel, (response) => unfiltered.push(readBooth(response)));

  try {
    await delay(4000);
    for (const [index, boothId] of ['booth-a', 'booth-b', 'booth-a', 'booth-b'].entries()) {
      await tablesDB.createRow({ databaseId, tableId, rowId: `rt-${index}`, data: { boothId, label: 'rt' } });
    }
    await delay(5000);
  } finally {
    await Promise.resolve(unsubFiltered).then((u) => (typeof u === 'function' ? u() : (u as { close?: () => unknown })?.close?.())).catch(() => undefined);
    await Promise.resolve(unsubAll).then((u) => (typeof u === 'function' ? u() : (u as { close?: () => unknown })?.close?.())).catch(() => undefined);
  }

  const detail = `filtered=[${filtered.join(',')}] unfiltered=[${unfiltered.join(',')}]`;
  if (unfiltered.length === 0) {
    results.push({ name: 'Realtime boothId query filter', outcome: 'FAILED', detail: `no events reached the unfiltered subscriber; ${detail}` });
  } else if (filtered.length > 0 && filtered.every((booth) => booth === 'booth-a')) {
    results.push({ name: 'Realtime boothId query filter', outcome: 'SUPPORTED', detail });
  } else {
    results.push({ name: 'Realtime boothId query filter', outcome: 'NOT_SUPPORTED', detail });
  }
}

async function main(): Promise<void> {

  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const apiKey = process.env.APPWRITE_API_KEY;
  if (!endpoint || !projectId || !apiKey) {
    throw new Error('Set APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and APPWRITE_API_KEY for an isolated project.');
  }

  const tablesDB = new TablesDB(new ServerClient().setEndpoint(endpoint).setProject(projectId).setKey(apiKey));
  const databaseId = `probe-rt-${Date.now()}`;
  const tableId = 'probe_votes';
  console.log(`Probing ${endpoint} (project ${projectId}) in temporary database ${databaseId}`);

  await tablesDB.create({ databaseId, name: 'Realtime probe', enabled: true });
  try {
    await tablesDB.createTable({ databaseId, tableId, name: 'Probe votes', permissions: [Permission.read(Role.any())] });
    await tablesDB.createStringColumn({ databaseId, tableId, key: 'boothId', size: 64, required: false });
    await tablesDB.createStringColumn({ databaseId, tableId, key: 'label', size: 64, required: false });
    await waitForColumns(tablesDB, databaseId, tableId);
    for (const boothId of ['seed-1', 'seed-2', 'seed-3']) {
      await tablesDB.createRow({ databaseId, tableId, rowId: boothId, data: { boothId, label: 'seed' } });
    }
    await probeListShapes(tablesDB, databaseId, tableId);
    await probeRealtimeFilter(tablesDB, endpoint, projectId, databaseId, tableId);
  } finally {
    await tablesDB.delete({ databaseId });
    console.log(`Deleted temporary database ${databaseId}`);
  }

  for (const result of results) {
    console.log(`${result.outcome.padEnd(13)} ${result.name}${result.detail ? `  (${result.detail})` : ''}`);
  }
  process.exit(process.exitCode ?? 0);
}

main().catch((error: unknown) => {
  console.error('Probe failed:', describeError(error));
  process.exit(1);
});
