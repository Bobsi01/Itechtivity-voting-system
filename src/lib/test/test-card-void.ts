import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mock } from 'node:test';
import { TablesDB } from 'node-appwrite';

// Non-placeholder values make the broadcast helpers attempt a write, which is captured below.
process.env.NEXTAUTH_SECRET = 'isolated-card-void-session-secret-value';
process.env.EVENT_HMAC_SECRET = 'isolated-card-void-qr-signature-secret';
process.env.APPWRITE_API_KEY = 'isolated-card-void-test-key';
process.env.APPWRITE_ENDPOINT = 'https://card-void.invalid/v1';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, deriveTallyRowId, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { encodeStubPayload } = require('../crypto/stub-tokens') as typeof import('../crypto/stub-tokens');
const { rateLimiter } = require('../security/rate-limiter') as typeof import('../security/rate-limiter');
const { countCardVotes, describeBoothStamp, describeRestoreWarning, describeStatusChange, describeStudentNumber, describeVoidWarning, getRefundOffer } =
  require('../cards/card-inspector-view') as typeof import('../cards/card-inspector-view');
const { formatFileTimestamp } = require('../export/file-timestamp') as typeof import('../export/file-timestamp');
const { PATCH, GET: inspectCard } = require('../../app/api/admin/cards/route') as typeof import('../../app/api/admin/cards/route');
const { POST: refundCard } = require('../../app/api/admin/cards/refund/route') as typeof import('../../app/api/admin/cards/refund/route');
const { GET: readDeskSummary } = require('../../app/api/registration/summary/route') as typeof import('../../app/api/registration/summary/route');
const { POST: castVote } = require('../../app/api/vote/route') as typeof import('../../app/api/vote/route');
const { GET: readBooths } = require('../../app/api/booths/route') as typeof import('../../app/api/booths/route');
const { GET: readHistory } = require('../../app/api/history/route') as typeof import('../../app/api/history/route');
const { GET: exportCsv } = require('../../app/api/admin/export/route') as typeof import('../../app/api/admin/export/route');

type Data = Record<string, unknown>;
type Row = Data & { $id: string; $createdAt: string; $updatedAt: string };
interface Operation { action: string; tableId: string; rowId: string; data: Data }
interface Transaction { id: string; startedAt: number; operations: Operation[] }
interface ParsedQuery { method: string; attribute?: string; values?: unknown[] }

const BOOTHS = ['booth-a', 'booth-b'];

let clock = Date.parse('2026-12-24T00:00:00.000Z');
let tables = new Map<string, Map<string, Row>>();
let transactions = new Map<string, Transaction>();
let commits: Operation[][] = [];
let broadcasts: string[] = [];
let sessionRole: 'ADMIN' | 'EXHIBITOR' = 'ADMIN';
// A vote races an administrator's void, so the booth's request carries its own session.
const boothRequest = new AsyncLocalStorage<'EXHIBITOR'>();
const currentRole = () => boothRequest.getStore() ?? sessionRole;

// Appwrite rejects a write to a row changed after the transaction began. Turning this off leaves
// only unique row IDs, which is what is left when that check misses a commit still in progress.
let detectsStaleWrites = true;
let holdCommit: ((transaction: Transaction) => Promise<void>) | null = null;

function tick(): number {

  clock += 1;
  return clock;
}

function table(tableId: string): Map<string, Row> {

  let rows = tables.get(tableId);
  if (!rows) {
    rows = new Map();
    tables.set(tableId, rows);
  }
  return rows;
}

function put(tableId: string, rowId: string, data: Data): void {

  const at = new Date(tick()).toISOString();
  table(tableId).set(rowId, { $createdAt: at, ...table(tableId).get(rowId), ...data, $id: rowId, $updatedAt: at });
}

function fail(code: number, type: string): never {

  throw Object.assign(new Error(type), { code, type });
}

function commit(transaction: Transaction): void {

  const snapshot = new Map([...tables].map(([tableId, rows]) => [tableId, new Map(rows)]));
  try {
    for (const { action, tableId, rowId, data } of transaction.operations) {
      const current = table(tableId).get(rowId);

      if (action === 'create') {
        if (current) fail(409, 'transaction_conflict');
        put(tableId, rowId, data);
        continue;
      }

      if (!current) fail(404, 'row_not_found');
      if (action === 'update') {
        if (detectsStaleWrites && Date.parse(current.$updatedAt) > transaction.startedAt) fail(409, 'transaction_conflict');
        put(tableId, rowId, data);
        continue;
      }

      // Increments are relative and carry no timestamp check in Appwrite.
      const column = String(data.column);
      const next = Number(current[column]) + (action === 'decrement' ? -1 : 1) * Number(data.value);
      if (action === 'decrement' && next < Number(data.min)) fail(400, 'column_limit_exceeded');
      put(tableId, rowId, { [column]: next });
    }
    commits.push(transaction.operations);
  } catch (error) {
    tables = snapshot;
    throw error;
  }
}

function matching(tableId: string, rawQueries: string[] = []): Row[] {

  const queries = rawQueries.map((raw) => JSON.parse(raw) as ParsedQuery);
  let rows = [...table(tableId).values()];
  let limit = 25;

  for (const query of queries) {
    const attribute = query.attribute ?? '';
    if (query.method === 'equal') rows = rows.filter((row) => query.values?.includes(row[attribute]));
    else if (query.method === 'limit') limit = Number(query.values?.[0]);
    else if (query.method === 'orderAsc') rows.sort((a, b) => String(a[attribute]).localeCompare(String(b[attribute]), 'en', { numeric: true }));
    else if (query.method === 'orderDesc') rows.sort((a, b) => String(b[attribute]).localeCompare(String(a[attribute]), 'en', { numeric: true }));
    else if (query.method === 'cursorAfter') rows = rows.slice(rows.findIndex((row) => row.$id === query.values?.[0]) + 1);
  }

  return rows.slice(0, limit).map((row) => ({ ...row }));
}

async function later<T>(result: () => T): Promise<T> {

  await new Promise((resolve) => setImmediate(resolve));
  return result();
}

const account = () => ({
  $id: `user-${currentRole()}`,
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: `${currentRole().toLowerCase()}@example.test`,
  fullName: 'Card Void Tester',
  role: currentRole(),
  boothId: currentRole() === 'EXHIBITOR' ? BOOTHS[0] : null,
});

// One card read answered from before another request's commit, as when the card and its stubs are read around it.
let staleCard: Row | null = null;

const tablesDB = getTablesDB();
const spies = [
  mock.method(tablesDB, 'getRow', (params: { tableId: string; rowId: string }) => later(() => {

    if (params.tableId === CORE_TABLES.USERS && params.rowId === account().$id) return account();
    if (staleCard?.$id === params.rowId) {
      const row = staleCard;
      staleCard = null;
      return row;
    }
    const row = table(params.tableId).get(params.rowId);
    return row ? { ...row } : fail(404, 'row_not_found');
  })),
  mock.method(tablesDB, 'listRows', (params: { tableId: string; queries?: string[] }) => later(() => {

    const rows = matching(params.tableId, params.queries);
    return { total: rows.length, rows };
  })),
  mock.method(tablesDB, 'createRow', (params: { tableId: string; rowId: string; data: Data }) =>
    later(() => put(params.tableId, params.rowId, params.data))),
  mock.method(tablesDB, 'createTransaction', () => later(() => {

    const id = `tx-${tick()}`;
    transactions.set(id, { id, startedAt: clock, operations: [] });
    return { $id: id };
  })),
  mock.method(tablesDB, 'createOperations', (params: { transactionId: string; operations: Operation[] }) =>
    later(() => transactions.get(params.transactionId)?.operations.push(...params.operations))),
  mock.method(tablesDB, 'updateTransaction', async (params: { transactionId: string; commit?: boolean }) => {

    const transaction = transactions.get(params.transactionId);
    if (!transaction || !params.commit) return {};
    if (holdCommit) await holdCommit(transaction);
    return later(() => commit(transaction));
  }),
  mock.method(TablesDB.prototype, 'createRow', (params: { data: { action?: string } }) => {

    if (params.data.action) broadcasts.push(params.data.action);
    return Promise.resolve({});
  }),
  mock.method(headers, 'cookies', async () => ({
    get: (name: string) => {

      if (name !== 'itech2027_session') return undefined;
      const user = account();
      return { value: signSession({ userId: user.$id, email: user.email, fullName: user.fullName, role: user.role, boothId: user.boothId, accountVersion: user.$updatedAt }) };
    },
  })),
];

const awardId = (slot: number) => `award-${slot}`;
const stubId = (card: string, slot: number) => `${card}-s${slot}`;
const serialOf = (card: string) => `B27-B01-${card.slice(-1).padStart(4, '0')}`;

function seed(): void {

  tables = new Map();
  transactions = new Map();
  commits = [];
  broadcasts = [];
  detectsStaleWrites = true;
  holdCommit = null;
  sessionRole = 'ADMIN';
  put(CORE_TABLES.EVENT_CONFIG, 'singleton', { isVotingOpen: true });
  BOOTHS.forEach((boothId, index) => put(CORE_TABLES.BOOTHS, boothId, { code: `CS-0${index + 1}`, projectTitle: `Project ${index + 1}` }));
  for (let slot = 1; slot <= 6; slot += 1) {
    put(CORE_TABLES.AWARDS, awardId(slot), { slotNumber: slot, title: `Award ${slot}`, isActive: true });
  }
}

/** Adds a card. `votes[n]` is the booth that stub n + 1 voted for. */
function addCard(card: string, votes: string[] = [], options: { isSold?: boolean } = {}): void {

  const isSold = options.isSold ?? true;
  put(CORE_TABLES.BINGO_CARDS, card, {
    cardSerial: serialOf(card),
    masterQrHash: `MASTER:${serialOf(card)}`,
    status: isSold ? 'ACTIVATED' : 'GENERATED',
    transactionId: isSold ? `sale-${card}` : null,
  });

  for (let slot = 1; slot <= 6; slot += 1) {
    const boothId = votes[slot - 1];
    const id = stubId(card, slot);
    put(CORE_TABLES.TICKET_STUBS, id, {
      bingoCardId: card,
      slotNumber: slot,
      awardId: awardId(slot),
      stubSerial: `${serialOf(card)}-S${slot}`,
      status: boothId ? 'REDEEMED' : isSold ? 'ACTIVATED' : 'INACTIVE',
    });
    if (!boothId) continue;

    put(CORE_TABLES.VOTES, id, { ticketStubId: id, boothId, awardId: awardId(slot), stubSerial: `${serialOf(card)}-S${slot}`, cardSerial: serialOf(card) });
    const tallyId = deriveTallyRowId(boothId, awardId(slot));
    const count = Number(table(CORE_TABLES.BOOTH_AWARD_TALLIES).get(tallyId)?.voteCount ?? 0);
    put(CORE_TABLES.BOOTH_AWARD_TALLIES, tallyId, { boothId, awardId: awardId(slot), voteCount: count + 1 });
  }
}

const tallyFor = (boothId: string, slot: number) =>
  Number(table(CORE_TABLES.BOOTH_AWARD_TALLIES).get(deriveTallyRowId(boothId, awardId(slot)))?.voteCount ?? 0);
const totalFor = (boothId: string) => [1, 2, 3, 4, 5, 6].reduce((sum, slot) => sum + tallyFor(boothId, slot), 0);
const totals = () => BOOTHS.map(totalFor);
const statuses = (card: string) => [1, 2, 3, 4, 5, 6].map((slot) => table(CORE_TABLES.TICKET_STUBS).get(stubId(card, slot))?.status);
const cardStatus = (card: string) => table(CORE_TABLES.BINGO_CARDS).get(card)?.status;
const auditSummaries = () => [...table(CORE_TABLES.AUDIT_LOGS).values()]
  .filter((row) => String(row.action).startsWith('ADMIN_'))
  .map((row) => String(row.summary));
const all = (status: string) => Array<string>(6).fill(status);

async function change(card: string, action: 'VOID' | 'RESTORE'): Promise<{ changed: boolean; voteCount: number }> {

  sessionRole = 'ADMIN';
  const response = await PATCH(new Request('http://localhost/api/admin/cards', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cardId: card, action }),
  }));
  assert.equal(response.status, 200, `${action} ${card}`);
  await new Promise((resolve) => setImmediate(resolve));
  return response.json() as Promise<{ changed: boolean; voteCount: number }>;
}

async function testVoidAndRestore(): Promise<void> {

  seed();
  addCard('card-1', [], { isSold: false });
  assert.equal((await change('card-1', 'VOID')).voteCount, 0);
  assert.deepEqual(statuses('card-1'), all('VOID'));
  assert.deepEqual(totals(), [0, 0]);
  assert.equal((await change('card-1', 'RESTORE')).voteCount, 0);
  assert.equal(cardStatus('card-1'), 'GENERATED');
  assert.deepEqual(statuses('card-1'), all('INACTIVE'));
  console.log('PASS unsold card with no votes: void and restore leave tallies alone.');

  seed();
  addCard('card-1', ['booth-a']);
  addCard('card-2', ['booth-a', 'booth-b']);
  assert.equal((await change('card-1', 'VOID')).voteCount, 1);
  assert.deepEqual(totals(), [1, 1], 'only the voided card leaves the tallies');
  assert.equal(table(CORE_TABLES.VOTES).size, 3, 'vote rows are kept');
  assert.equal((await change('card-1', 'RESTORE')).voteCount, 1);
  assert.deepEqual(totals(), [2, 1]);
  assert.deepEqual(statuses('card-1'), ['REDEEMED', ...Array<string>(5).fill('ACTIVATED')]);
  console.log('PASS one vote is removed and put back.');

  seed();
  const sixVotes = ['booth-a', 'booth-a', 'booth-a', 'booth-a', 'booth-b', 'booth-b'];
  addCard('card-1', sixVotes);
  addCard('card-2', ['booth-a', 'booth-b']);
  for (let round = 0; round < 2; round += 1) {
    commits = [];
    assert.equal((await change('card-1', 'VOID')).voteCount, 6);
    assert.deepEqual(totals(), [1, 1]);
    assert.equal(tallyFor('booth-a', 1), 1, 'removed per booth and award');
    assert.equal(tallyFor('booth-a', 3), 0);
    assert.deepEqual(statuses('card-1'), all('VOID'));
    assert.equal(commits.length, 1, 'one transaction holds the whole void');
    assert.ok(commits[0].length <= 21, `a void stages at most 21 operations, staged ${commits[0].length}`);
    assert.equal((await change('card-1', 'RESTORE')).voteCount, 6);
    assert.deepEqual(totals(), [5, 3]);
    assert.deepEqual(statuses('card-1'), all('REDEEMED'));
  }
  assert.match(auditSummaries()[0], /Votes removed from the results: 6\.$/);
  assert.match(auditSummaries()[1], /Votes put back in the results: 6\.$/);
  assert.ok(!auditSummaries().join().includes('Reason'), 'no invented reason');
  console.log('PASS six votes over two booths survive two rounds of void and restore.');

  seed();
  addCard('card-1', ['booth-a', 'booth-b']);
  await change('card-1', 'VOID');
  const auditCount = auditSummaries().length;
  broadcasts = [];
  commits = [];
  assert.equal((await change('card-1', 'VOID')).changed, false);
  assert.equal(auditSummaries().length, auditCount, 'a repeat void writes no second audit row');
  assert.deepEqual(commits.flat(), []);
  assert.deepEqual(broadcasts, []);
  assert.deepEqual(totals(), [0, 0]);
  await change('card-1', 'RESTORE');
  assert.deepEqual(broadcasts, ['ADMIN_RESTORE_CARD'], 'screens are told to reread');
  assert.equal((await change('card-1', 'RESTORE')).changed, false);
  assert.deepEqual(totals(), [1, 1]);
  console.log('PASS repeated void and repeated restore change nothing.');

  // Voided before votes were taken out: voted stubs stayed REDEEMED and stayed counted.
  seed();
  addCard('card-1', ['booth-a', 'booth-b']);
  put(CORE_TABLES.BINGO_CARDS, 'card-1', { status: 'VOID' });
  for (let slot = 3; slot <= 6; slot += 1) put(CORE_TABLES.TICKET_STUBS, stubId('card-1', slot), { status: 'VOID' });
  assert.equal((await change('card-1', 'RESTORE')).voteCount, 0);
  assert.deepEqual(totals(), [1, 1], 'restoring does not count the votes twice');
  assert.deepEqual(statuses('card-1'), ['REDEEMED', 'REDEEMED', 'ACTIVATED', 'ACTIVATED', 'ACTIVATED', 'ACTIVATED']);
  assert.equal((await change('card-1', 'VOID')).voteCount, 2);
  assert.deepEqual(totals(), [0, 0]);
  console.log('PASS a card voided under the old rule restores once, and a new void removes its votes.');

  seed();
  addCard('card-1', ['booth-a', 'booth-a']);
  put(CORE_TABLES.BOOTH_AWARD_TALLIES, deriveTallyRowId('booth-a', awardId(1)), { voteCount: 0 });
  await change('card-1', 'VOID');
  assert.deepEqual([tallyFor('booth-a', 1), tallyFor('booth-a', 2)], [0, 0], 'a tally never goes below zero');
  console.log('PASS tallies never go below zero.');
}

/** Holds the first two commits until both are staged, so both transactions read the same rows. */
function raceCommits(isFirst: (transaction: Transaction) => boolean): void {

  const waiting: Array<{ transaction: Transaction; release: () => void }> = [];
  let isReleased = false;

  holdCommit = (transaction) => {
    if (isReleased) return Promise.resolve();
    return new Promise<void>((release) => {
      waiting.push({ transaction, release });
      if (waiting.length < 2) return;
      isReleased = true;
      waiting.sort((a, b) => Number(isFirst(b.transaction)) - Number(isFirst(a.transaction)));
      waiting[0].release();
      setImmediate(() => setImmediate(() => setImmediate(waiting[1].release)));
    });
  };
}

function vote(card: string, slot: number): Promise<Response> {

  rateLimiter.reset('vote-input:user-EXHIBITOR:2026-12-10T00:00:00.000Z');
  rateLimiter.reset('vote:booth-a');
  return boothRequest.run('EXHIBITOR', () => castVote(new Request('http://localhost/api/vote', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `race-${tick()}` },
    body: JSON.stringify({
      qrPayload: encodeStubPayload(`${serialOf(card)}-S${slot}`, slot, process.env.EVENT_HMAC_SECRET as string),
      boothId: 'booth-a',
    }),
  })));
}

const isVoteCommit = (transaction: Transaction) =>
  transaction.operations.some((operation) => operation.tableId === CORE_TABLES.VOTES);

async function testRaces(isChecked: boolean): Promise<void> {

  const mode = isChecked ? 'with' : 'without';

  for (const isVoteFirst of [true, false]) {
    seed();
    addCard('card-1', ['booth-a']);
    detectsStaleWrites = isChecked;
    raceCommits((transaction) => isVoteCommit(transaction) === isVoteFirst);
    const [response] = await Promise.all([vote('card-1', 2), change('card-1', 'VOID')]);
    const order = `${isVoteFirst ? 'vote' : 'void'} first, ${mode} the timestamp check`;
    assert.equal(response.status, isVoteFirst ? 200 : 400, order);
    assert.equal(cardStatus('card-1'), 'VOID', order);
    assert.deepEqual(totals(), [0, 0], `${order}: no vote of a voided card is counted`);
    assert.deepEqual(statuses('card-1'), all('VOID'), order);
    await change('card-1', 'RESTORE');
    assert.deepEqual(totals(), [table(CORE_TABLES.VOTES).size, 0], `${order}: restore counts each vote once`);
  }

  seed();
  addCard('card-1', ['booth-a', 'booth-b']);
  addCard('card-2', ['booth-a', 'booth-b']);
  detectsStaleWrites = isChecked;
  raceCommits(() => false);
  const voids = await Promise.all([change('card-1', 'VOID'), change('card-1', 'VOID')]);
  assert.deepEqual(voids.map((result) => result.changed).sort(), [false, true], `two voids ${mode} the check`);
  assert.deepEqual(totals(), [1, 1], 'two voids subtract once');
  assert.equal(auditSummaries().length, 1);

  raceCommits(() => false);
  const restores = await Promise.all([change('card-1', 'RESTORE'), change('card-1', 'RESTORE')]);
  assert.deepEqual(restores.map((result) => result.changed).sort(), [false, true], `two restores ${mode} the check`);
  assert.deepEqual(totals(), [2, 2], 'two restores add once');
  assert.equal(auditSummaries().length, 2);

  seed();
  addCard('card-1', ['booth-a']);
  detectsStaleWrites = false;
  const cardBeforeVoid = { ...table(CORE_TABLES.BINGO_CARDS).get('card-1') } as Row;
  assert.equal((await change('card-1', 'VOID')).changed, true);
  staleCard = cardBeforeVoid;
  assert.equal((await change('card-1', 'VOID')).changed, false, 'a void that read the card early and its stubs late');
  assert.equal(auditSummaries().length, 1, 'and it writes no second audit entry');
  console.log(`PASS races ${mode} Appwrite's timestamp check: vote against void, two voids, two restores.`);
}

async function testInspectorKeepsVotes(): Promise<void> {

  seed();
  addCard('card-1', ['booth-a']);
  await change('card-1', 'VOID');
  const response = await inspectCard(new Request(`http://localhost/api/admin/cards?serial=${serialOf('card-1')}`));
  const body = await response.json() as { card: { stubs: Array<{ status: string; vote: unknown }> } };
  assert.equal(body.card.stubs[0].status, 'VOID');
  assert.ok(body.card.stubs[0].vote, 'the inspector can still show the set-aside vote');
  assert.ok(!JSON.stringify(body).includes('signatureHash'), 'no signatures reach the browser');
  console.log('PASS the inspector still shows a voided card\'s votes.');
}

async function download(type: string): Promise<{ fileName: string; lines: string[] }> {

  sessionRole = 'ADMIN';
  const response = await exportCsv(new Request(`http://localhost/api/admin/export?type=${type}`));
  assert.equal(response.status, 200, type);
  return {
    fileName: response.headers.get('content-disposition') ?? '',
    lines: (await response.text()).replace('\uFEFF', '').split('\r\n'),
  };
}

async function testListsAndExports(): Promise<void> {

  seed();
  addCard('card-1', ['booth-a']);
  addCard('card-2', ['booth-b', 'booth-a']);
  for (const card of ['card-1', 'card-2']) {
    put(CORE_TABLES.REGISTRATION_TRANSACTIONS, `sale-${card}`, { quantityBought: 1, cardSerialsText: serialOf(card) });
  }
  await change('card-1', 'VOID');

  sessionRole = 'EXHIBITOR';
  const booth = await (await readBooths(new Request('http://localhost/api/booths'))).json() as
    { booth: { totalVotes: number; recentScans: Array<{ stubSerial: string }> } };
  assert.equal(booth.booth.totalVotes, 1);
  assert.deepEqual(booth.booth.recentScans.map((scan) => scan.stubSerial), [`${serialOf('card-2')}-S2`]);

  // The fake ignores the `or` text filter, so a search matches every vote of the booth.
  for (const search of ['', '?search=B27']) {
    const history = await (await readHistory(new Request(`http://localhost/api/history${search}`))).json() as
      { history: Array<{ stubSerial: string }>; stats: { totalVotesScanned: number } };
    assert.equal(history.stats.totalVotesScanned, 1, `history total ${search}`);
    assert.deepEqual(history.history.map((entry) => entry.stubSerial), [`${serialOf('card-2')}-S2`], `history list ${search}`);
  }
  console.log('PASS booth screen and /api/history leave out a voided card\'s votes.');

  const votes = await download('votes');
  assert.ok(votes.lines[0].endsWith('"Scanned By User","Counted"'));
  const lineFor = (serial: string) => votes.lines.find((line) => line.includes(serial)) ?? '';
  assert.ok(lineFor(`${serialOf('card-1')}-S1`).endsWith('"No, card voided"'));
  assert.ok(lineFor(`${serialOf('card-2')}-S1`).endsWith('"Yes"'));
  assert.match(votes.fileName, /-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.csv/);

  const registrations = await download('registrations');
  assert.ok(registrations.lines[0].endsWith('"Amount Paid (PHP)","Voided Card Serials","Refunded Card Serials","Amount Refunded (PHP)"'));
  assert.ok(registrations.lines.some((line) => line.endsWith(`"${serialOf('card-1')}","","0"`)));
  assert.ok(registrations.lines.some((line) => line.endsWith('"Not recorded","","","0"')));

  assert.ok((await download('audit')).lines[0].startsWith('"Timestamp (UTC)",'));
  assert.equal(formatFileTimestamp(new Date('2026-12-23T21:19:35.000Z')), '2026-12-24T05-19-35');
  console.log('PASS exports mark voided cards and are named in Philippine time.');
}

function testInspectorWording(): void {

  const vote = {};
  assert.deepEqual(countCardVotes([
    { status: 'REDEEMED', vote }, { status: 'VOID', vote }, { status: 'VOID', vote: null }, { status: 'ACTIVATED', vote: null },
  ]), { counted: 1, setAside: 1 });
  assert.equal(describeVoidWarning(4, true), 'and its stubs stop working right away. Its 4 votes will no longer count. The payment stays recorded until you refund it. You can restore it later.');
  assert.equal(describeVoidWarning(0, false), 'and its stubs stop working right away. It has no votes to remove. You can restore it later.');
  assert.match(describeRestoreWarning(1), /Its 1 vote will count again\.$/);
  assert.ok(!describeRestoreWarning(0).includes('count again'));
  assert.equal(describeStatusChange('X', 'VOID', true, 2), 'Card X voided. 2 votes removed from the results.');
  assert.equal(describeStatusChange('X', 'VOID', false, 0), 'Card X was already void.');
  assert.deepEqual(describeBoothStamp([6]), ['S6 VOTED']);
  assert.deepEqual(describeBoothStamp([1, 2, 3, 4]), ['S1 S2 S3', 'S4', 'VOTED']);
  assert.equal(describeStudentNumber('CSD_STUDENT', null), 'Not given');
  assert.equal(describeStudentNumber('NON_CSD_STUDENT', null), 'Not given');
  assert.equal(describeStudentNumber('VISITOR', null), 'N/A (Non-student or guest)');
  console.log('PASS inspector wording: warnings, toasts, booth stamps and student numbers.');
}

async function refund(card: string): Promise<{ status: number; error?: string; message?: string; changed?: boolean; amount?: number }> {

  const response = await refundCard(new Request('http://localhost/api/admin/cards/refund', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cardId: card }),
  }));
  await new Promise((resolve) => setImmediate(resolve));
  return { status: response.status, ...await response.json() as object };
}

function addSale(card: string, data: Data): void {

  put(CORE_TABLES.REGISTRATION_TRANSACTIONS, `sale-${card}`, {
    buyerName: 'Refund Buyer', buyerType: 'VISITOR', processedByUserId: 'user-ADMIN', quantityBought: 1, cardSerialsText: serialOf(card), ...data,
  });
}

const refundedAmount = (card: string) => table(CORE_TABLES.BINGO_CARDS).get(card)?.refundedAmount;

async function testRefund(): Promise<void> {

  seed();
  addCard('card-1', ['booth-a', 'booth-b']);
  addCard('card-2', ['booth-a']);
  addSale('card-1', { quantityBought: 3, paymentMethod: 'CASH', amountPaid: 150 });

  sessionRole = 'EXHIBITOR';
  assert.equal((await refund('card-1')).status, 403, 'only an admin refunds');
  sessionRole = 'ADMIN';
  assert.deepEqual((({ status, error }) => [status, error])(await refund('card-1')), [409, 'CARD_NOT_VOID'], 'a working card is not refunded');
  assert.equal((await refund('card-9')).status, 404);
  assert.equal((await refund('bad id')).status, 400);

  await change('card-1', 'VOID');
  const votesBefore = JSON.stringify([...table(CORE_TABLES.VOTES)]);
  const totalsBefore = totals();
  const saleBefore = JSON.stringify(table(CORE_TABLES.REGISTRATION_TRANSACTIONS).get('sale-card-1'));
  broadcasts = [];
  const done = await refund('card-1');
  assert.deepEqual([done.status, done.changed, done.amount], [200, true, 50], 'one card of three gives back its own share');
  assert.equal(refundedAmount('card-1'), 50);
  assert.equal(cardStatus('card-1'), 'VOID');
  assert.deepEqual(broadcasts, ['ADMIN_REFUND_CARD']);
  assert.equal(JSON.stringify([...table(CORE_TABLES.VOTES)]), votesBefore, 'a refund never touches votes');
  assert.deepEqual(totals(), totalsBefore);
  assert.equal(JSON.stringify(table(CORE_TABLES.REGISTRATION_TRANSACTIONS).get('sale-card-1')), saleBefore, 'the sale record stays as it was');
  assert.equal(auditSummaries().at(-1), 'Card Void Tester (ADMIN) refunded PHP 50 (Cash) for voided Bingo Card #B27-B01-0001, sold to Refund Buyer.');

  const again = await refund('card-1');
  assert.deepEqual([again.status, again.changed, again.amount], [200, false, 50], 'a second refund changes nothing');
  assert.equal(auditSummaries().filter((summary) => summary.includes('refunded')).length, 1);

  const restore = await PATCH(new Request('http://localhost/api/admin/cards', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cardId: 'card-1', action: 'RESTORE' }),
  }));
  assert.deepEqual([restore.status, (await restore.json() as { error: string }).error], [409, 'CARD_REFUNDED']);
  assert.equal(cardStatus('card-1'), 'VOID');
  assert.deepEqual(totals(), totalsBefore);

  const desk = await (await readDeskSummary()).json() as { today: { cardsSold: number; cash: number; refunded: number } };
  assert.deepEqual([desk.today.cardsSold, desk.today.cash, desk.today.refunded], [3, 100, 50], 'desk cash goes down, cards sold do not');

  const { lines } = await download('registrations');
  assert.ok(lines[1].endsWith('"150","B27-B01-0001","B27-B01-0001","50"'), lines[1]);

  for (const [label, sale] of [['free', { paymentMethod: 'COMPLIMENTARY', amountPaid: 0 }], ['unrecorded', { paymentMethod: null, amountPaid: null }]] as const) {
    seed();
    addCard('card-1');
    addSale('card-1', sale);
    await change('card-1', 'VOID');
    assert.deepEqual((({ status, error }) => [status, error])(await refund('card-1')), [409, 'NOTHING_TO_REFUND'], label);
  }
  seed();
  addCard('card-1', [], { isSold: false });
  await change('card-1', 'VOID');
  assert.equal((await refund('card-1')).error, 'NOTHING_TO_REFUND', 'an unsold card has no payment');

  for (const isChecked of [true, false]) {
    seed();
    addCard('card-1', ['booth-a']);
    addSale('card-1', { paymentMethod: 'GCASH', amountPaid: 50 });
    await change('card-1', 'VOID');
    detectsStaleWrites = isChecked;
    const [refunded, restored] = await Promise.all([
      refund('card-1'),
      PATCH(new Request('http://localhost/api/admin/cards', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cardId: 'card-1', action: 'RESTORE' }) })),
    ]);
    assert.notEqual(refunded.status === 200, restored.status === 200, 'a refund and a restore at once: exactly one wins');
    assert.notEqual(refundedAmount('card-1') === 50, cardStatus('card-1') === 'ACTIVATED', 'never a refunded card that works');
  }

  const paid = { quantityBought: 2, paymentMethod: 'CASH' as const, amountPaid: 100 };
  assert.equal(getRefundOffer({ status: 'VOID', refundedAmount: null, transaction: paid }), 50);
  assert.equal(getRefundOffer({ status: 'ACTIVATED', refundedAmount: null, transaction: paid }), 0);
  assert.equal(getRefundOffer({ status: 'VOID', refundedAmount: 50, transaction: paid }), 0);
  assert.equal(getRefundOffer({ status: 'VOID', refundedAmount: null, transaction: null }), 0);
  console.log('PASS refund: once, voided paid cards only, votes untouched, desk cash and export follow, no restore after.');
}

async function main(): Promise<void> {

  testInspectorWording();

  await testVoidAndRestore();
  await testRaces(true);
  await testRaces(false);
  await testInspectorKeepsVotes();
  await testListsAndExports();
  await testRefund();
}

main().catch((error: unknown) => {
  console.error('FAIL test-card-void', error);
  process.exitCode = 1;
}).finally(() => {
  for (const spy of spies) spy.mock.restore();
});
