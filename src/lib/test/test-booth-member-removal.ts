import assert from 'node:assert/strict';
import { mock } from 'node:test';
import bcrypt from 'bcryptjs';
import { TablesDB } from 'node-appwrite';

process.env.NEXTAUTH_SECRET = 'isolated-member-removal-session-secret-value';
process.env.APPWRITE_API_KEY = 'isolated-member-removal-test-key';
process.env.APPWRITE_ENDPOINT = 'https://member-removal.invalid/v1';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession, getCurrentUser } = require('../auth/session') as typeof import('../auth/session');
const members = require('../../app/api/admin/booths/members/route') as typeof import('../../app/api/admin/booths/members/route');
const { POST: saveBooth } = require('../../app/api/admin/booths/route') as typeof import('../../app/api/admin/booths/route');
const { GET: exportCsv } = require('../../app/api/admin/export/route') as typeof import('../../app/api/admin/export/route');
const { POST: signIn } = require('../../app/api/auth/login/route') as typeof import('../../app/api/auth/login/route');

type Row = Record<string, unknown> & { $id: string };

const passwordHash = bcrypt.hashSync('right-password', 4);

function user(id: string, role: string, boothId: string | null, createdAt: string): Row {

  return {
    $id: id,
    $createdAt: createdAt,
    $updatedAt: createdAt,
    email: `${id}@example.test`,
    fullName: `Name ${id}`,
    role,
    boothId,
    passwordHash,
  };
}

function booth(id: string, code: string): Row {

  return { $id: id, code, projectTitle: `Project ${code}`, capstoneCategory: 'Web', mapSlot: null, tableNumber: code, logoUrl: null };
}

let store = new Map<string, Map<string, Row>>();
let sessionUserId = 'admin';
let revision = 0;

function table(tableId: string): Map<string, Row> {

  const rows = store.get(tableId) ?? new Map<string, Row>();
  store.set(tableId, rows);
  return rows;
}

function seed(): void {

  store = new Map();
  sessionUserId = 'admin';
  for (const row of [
    user('admin', 'ADMIN', null, '2026-12-01T00:00:00.000Z'),
    user('desk', 'REGISTRATION', null, '2026-12-01T00:00:00.000Z'),
    user('printer', 'PRODUCTION', null, '2026-12-01T00:00:00.000Z'),
    // The mate is listed first so the lead cannot be picked by insertion order
    user('mate', 'EXHIBITOR', 'booth-1', '2026-12-03T00:00:00.000Z'),
    user('lead', 'EXHIBITOR', 'booth-1', '2026-12-02T00:00:00.000Z'),
    user('other', 'EXHIBITOR', 'booth-2', '2026-12-02T00:00:00.000Z'),
  ]) table(CORE_TABLES.USERS).set(row.$id, row);
  table(CORE_TABLES.BOOTHS).set('booth-1', booth('booth-1', 'CS-01'));
  table(CORE_TABLES.BOOTHS).set('booth-2', booth('booth-2', 'CS-02'));
}

interface Staged {
  action: string;
  tableId: string;
  rowId: string;
  data?: Record<string, unknown>;
}

const staged = new Map<string, Staged[]>();
let transactionCount = 0;
let beforeNextCommit: (() => Promise<void>) | null = null;

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

function matches(row: Row, query: string): boolean {

  const parsed = JSON.parse(query) as { method: string; attribute?: string; values?: unknown[] };
  if (parsed.method !== 'equal' || !parsed.attribute) return true;
  return (parsed.values ?? []).includes(row[parsed.attribute]);
}

function listFor(tableId: string, queries: string[]): Row[] {

  let rows = [...table(tableId).values()].filter((row) => queries.every((query) => matches(row, query)));
  if (queries.some((query) => query.includes('orderAsc') && query.includes('$createdAt'))) {
    rows = rows.sort((left, right) => String(left.$createdAt).localeCompare(String(right.$createdAt)));
  }
  const limit = queries.map((query) => JSON.parse(query) as { method: string; values?: number[] }).find((query) => query.method === 'limit');
  return limit?.values ? rows.slice(0, limit.values[0]) : rows;
}

// Like Appwrite: nothing is visible before commit, and a duplicate row ID fails the whole commit.
function commit(operations: Staged[]): void {

  for (const operation of operations) {
    const exists = table(operation.tableId).has(operation.rowId);
    if (operation.action === 'create' && exists) throw { code: 409, type: 'transaction_conflict' };
    if (operation.action !== 'create' && !exists) throw { code: 404, type: 'row_not_found' };
  }

  for (const { action, tableId, rowId, data } of operations) {
    if (action === 'delete') {
      table(tableId).delete(rowId);
      continue;
    }
    revision += 1;
    const $updatedAt = new Date(Date.parse('2026-12-24T00:00:00.000Z') + revision).toISOString();
    table(tableId).set(rowId, { ...table(tableId).get(rowId), ...data, $id: rowId, $updatedAt });
  }
}

interface RowParams {
  tableId: string;
  rowId: string;
  data?: Record<string, unknown>;
  transactionId?: string;
}

async function write(action: string, params: RowParams): Promise<Row> {

  await pause();
  const operation = { action, tableId: params.tableId, rowId: params.rowId, data: params.data };
  if (params.transactionId) staged.get(params.transactionId)?.push(operation);
  else commit([operation]);
  return { $id: params.rowId, ...params.data };
}

const tablesDB = getTablesDB();
mock.method(tablesDB, 'getRow', async (params: RowParams) => {

  await pause();
  const row = table(params.tableId).get(params.rowId);
  if (!row) throw { code: 404, type: 'row_not_found' };
  return { ...row };
});
mock.method(tablesDB, 'listRows', async (params: { tableId: string; queries?: string[] }) => {

  await pause();
  return { total: 0, rows: listFor(params.tableId, params.queries ?? []).map((row) => ({ ...row })) };
});
mock.method(tablesDB, 'createRow', (params: RowParams) => write('create', params));
mock.method(tablesDB, 'updateRow', (params: RowParams) => write('update', params));
mock.method(tablesDB, 'deleteRow', (params: RowParams) => write('delete', params));
mock.method(tablesDB, 'createOperations', async (params: { transactionId: string; operations: Staged[] }) => {

  await pause();
  staged.get(params.transactionId)?.push(...params.operations);
  return {};
});
mock.method(tablesDB, 'createTransaction', async () => {

  transactionCount += 1;
  staged.set(`tx-${transactionCount}`, []);
  return { $id: `tx-${transactionCount}` };
});
mock.method(tablesDB, 'updateTransaction', async (params: { transactionId: string; commit?: boolean }) => {

  if (params.commit) {
    const hook = beforeNextCommit;
    beforeNextCommit = null;
    if (hook) await hook();
    commit(staged.get(params.transactionId) ?? []);
  }
  staged.delete(params.transactionId);
  return {};
});
mock.method(TablesDB.prototype, 'createRow', async () => ({}));
mock.method(TablesDB.prototype, 'upsertRow', async () => ({}));
mock.method(console, 'warn', () => undefined);

function tokenFor(userId: string): string | undefined {

  const account = table(CORE_TABLES.USERS).get(userId);
  if (!account) return undefined;
  return signSession({
    userId,
    email: String(account.email),
    fullName: String(account.fullName),
    role: account.role as 'ADMIN' | 'PRODUCTION' | 'REGISTRATION' | 'EXHIBITOR',
    boothId: account.boothId as string | null,
    accountVersion: String(account.$updatedAt),
  });
}

let sessionToken: string | undefined;
mock.method(headers, 'cookies', async () => ({
  get: (name: string) => (name === 'itech2027_session' && sessionToken ? { value: sessionToken } : undefined),
  set: () => undefined,
}));

function actAs(userId: string): void {

  sessionUserId = userId;
  sessionToken = tokenFor(sessionUserId);
}

function reset(): void {

  seed();
  actAs('admin');
}

function removeRequest(body: unknown): Request {

  return new Request('http://localhost/api/admin/booths/members', { method: 'DELETE', body: JSON.stringify(body) });
}

const remove = (userId: string, boothId = 'booth-1') => members.DELETE(removeRequest({ boothId, userId }));

const userIds = () => [...table(CORE_TABLES.USERS).keys()].sort();
const auditEntries = () => [...table(CORE_TABLES.AUDIT_LOGS).values()];

async function refusal(response: Response): Promise<{ status: number; error: string; message?: string }> {

  const body = await response.json() as { error: string; message?: string };
  return { status: response.status, ...body };
}

async function testOnlyAdmin(): Promise<void> {

  for (const userId of ['lead', 'mate', 'desk', 'printer']) {
    reset();
    actAs(userId);
    const before = userIds();
    assert.equal((await remove('mate')).status, 403, `${userId} cannot remove`);
    assert.equal((await members.GET(new Request('http://localhost/api/admin/booths/members?boothId=booth-1'))).status, 403);
    assert.deepEqual(userIds(), before);
    assert.equal(auditEntries().length, 0);
  }

  reset();
  sessionToken = undefined;
  assert.equal((await remove('mate')).status, 403, 'signed out cannot remove');
  console.log('PASS removal and listing are refused for every non-admin role.');
}

async function testList(): Promise<void> {

  reset();
  const response = await members.GET(new Request('http://localhost/api/admin/booths/members?boothId=booth-1'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    members: [
      { id: 'lead', fullName: 'Name lead', email: 'lead@example.test', isLead: true },
      { id: 'mate', fullName: 'Name mate', email: 'mate@example.test', isLead: false },
    ],
  });
  for (const query of ['', '?boothId=', '?boothId=bad%20id']) {
    const invalid = await members.GET(new Request(`http://localhost/api/admin/booths/members${query}`));
    assert.equal(invalid.status, 400);
  }
  console.log('PASS the list has names, emails and the lead marker, and no password hash.');
}

async function testRefusals(): Promise<void> {

  const cases = [
    { label: 'another booth', userId: 'other', status: 404, error: 'ACCOUNT_NOT_ON_BOOTH' },
    { label: 'staff account', userId: 'desk', status: 403, error: 'STAFF_ACCOUNT_PROTECTED' },
    { label: 'admin account', userId: 'admin', status: 403, error: 'STAFF_ACCOUNT_PROTECTED' },
    { label: 'lead account', userId: 'lead', status: 409, error: 'LEAD_ACCOUNT_PROTECTED' },
    { label: 'unknown ID', userId: 'nobody', status: 404, error: 'ACCOUNT_NOT_FOUND' },
  ];

  for (const expected of cases) {
    reset();
    const before = userIds();
    const result = await refusal(await remove(expected.userId));
    assert.equal(result.status, expected.status, expected.label);
    assert.equal(result.error, expected.error, expected.label);
    assert.ok(result.message, `${expected.label} says what happened`);
    assert.deepEqual(userIds(), before, expected.label);
    assert.equal(auditEntries().length, 0, expected.label);
  }

  reset();
  assert.equal((await remove('mate', 'booth-missing')).status, 404);
  for (const body of [{}, { boothId: 'booth-1' }, { boothId: 'booth-1', userId: 'bad id' }, { boothId: 'booth-1', userId: 'mate', extra: 1 }]) {
    assert.equal((await members.DELETE(removeRequest(body))).status, 400);
  }
  assert.equal((await members.DELETE(removeRequest({ boothId: 'x'.repeat(5000), userId: 'mate' }))).status, 413);
  assert.ok(table(CORE_TABLES.USERS).has('mate'));
  console.log('PASS wrong booth, staff, lead, unknown ID and bad input change nothing.');
}

async function testRemoval(): Promise<void> {

  reset();
  table(CORE_TABLES.VOTES).set('stub-1', { $id: 'stub-1', ticketStubId: 'stub-1', boothId: 'booth-1', scannedByUserId: 'mate', $createdAt: '2026-12-24T01:00:00.000Z' });
  const mateToken = tokenFor('mate');

  const response = await remove('mate');
  assert.equal(response.status, 200);
  assert.ok(!table(CORE_TABLES.USERS).has('mate'));
  assert.ok(table(CORE_TABLES.VOTES).has('stub-1'), 'their votes stay');

  const entries = auditEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].action, 'ADMIN_BOOTH_MEMBER_REMOVE');
  assert.equal(entries[0].userId, 'admin');
  assert.equal(entries[0].summary, 'Name admin (ADMIN) removed the booth account of Name mate (mate@example.test) from booth CS-01.');
  assert.deepEqual(JSON.parse(String(entries[0].details)), {
    boothId: 'booth-1', boothCode: 'CS-01', userId: 'mate', email: 'mate@example.test', fullName: 'Name mate',
  });

  sessionToken = mateToken;
  assert.equal(await getCurrentUser(), null, 'the open session stops on the next request');
  const login = await signIn(new Request('http://localhost/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'mate@example.test', password: 'right-password' }),
  }));
  assert.equal(login.status, 401);

  actAs('lead');
  assert.equal((await getCurrentUser())?.userId, 'lead', 'other accounts stay signed in');

  actAs('admin');
  const csv = await (await exportCsv(new Request('http://localhost/api/admin/export?type=votes'))).text();
  assert.ok(csv.includes('Removed account'), 'the vote export names a removed scanner');

  const again = await refusal(await remove('mate'));
  assert.deepEqual([again.status, again.message], [404, 'That account was already removed.']);
  console.log('PASS one removal, one audit entry; session and sign-in stop; votes stay.');
}

async function testTwoAdmins(): Promise<void> {

  reset();
  const responses = await Promise.all([remove('mate'), remove('mate')]);
  const results = await Promise.all(responses.map(async (response) => ({ status: response.status, body: await response.json() as { message?: string } })));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 404]);
  assert.equal(results.find((result) => result.status === 404)?.body.message, 'That account was already removed.');
  assert.equal(auditEntries().filter((entry) => entry.action === 'ADMIN_BOOTH_MEMBER_REMOVE').length, 1);
  console.log('PASS two admins removing the same person: one removal, one "already removed".');
}

async function testReassignedDuringRemoval(): Promise<void> {

  reset();
  let saveStatus = 0;
  beforeNextCommit = async () => {

    const save = await saveBooth(new Request('http://localhost/api/admin/booths', {
      method: 'POST',
      body: JSON.stringify({ intent: 'update', code: 'CS-02', projectTitle: 'Project CS-02', capstoneCategory: 'Web', exhibitorEmail: 'mate@example.test' }),
    }));
    saveStatus = save.status;
  };

  const result = await refusal(await remove('mate'));
  assert.equal(saveStatus, 200);
  assert.deepEqual([result.status, result.error], [404, 'ACCOUNT_NOT_ON_BOOTH']);
  assert.equal(table(CORE_TABLES.USERS).get('mate')?.boothId, 'booth-2', 'the move wins and the account stays');
  assert.equal(auditEntries().filter((entry) => entry.action === 'ADMIN_BOOTH_MEMBER_REMOVE').length, 0);
  console.log('PASS an account moved to another booth mid-removal is kept.');
}

const changeEmail = (userId: string, email: unknown, boothId = 'booth-1') => members.PATCH(new Request('http://localhost/api/admin/booths/members', {
  method: 'PATCH', body: JSON.stringify({ boothId, userId, email }),
}));
const emailOf = (userId: string) => table(CORE_TABLES.USERS).get(userId)?.email;

async function testEmailChange(): Promise<void> {

  for (const userId of ['lead', 'mate', 'desk', 'printer']) {
    reset();
    actAs(userId);
    assert.equal((await changeEmail('lead', 'new@example.test')).status, 403, `${userId} cannot change an email`);
    assert.equal(emailOf('lead'), 'lead@example.test');
  }

  const cases = [
    { label: 'staff account', userId: 'desk', email: 'new@example.test', status: 403, error: 'STAFF_ACCOUNT_PROTECTED' },
    { label: 'another booth', userId: 'other', email: 'new@example.test', status: 404, error: 'ACCOUNT_NOT_ON_BOOTH' },
    { label: 'unknown ID', userId: 'nobody', email: 'new@example.test', status: 404, error: 'ACCOUNT_NOT_FOUND' },
    { label: 'used email', userId: 'lead', email: 'MATE@example.test', status: 409, error: 'EMAIL_IN_USE' },
    { label: 'staff email', userId: 'lead', email: 'admin@example.test', status: 409, error: 'EMAIL_IN_USE' },
    { label: 'not an email', userId: 'lead', email: 'not-an-email', status: 400, error: 'VALIDATION_FAILED' },
  ];
  for (const expected of cases) {
    reset();
    const before = JSON.stringify([...table(CORE_TABLES.USERS)]);
    const result = await refusal(await changeEmail(expected.userId, expected.email));
    assert.deepEqual([result.status, result.error], [expected.status, expected.error], expected.label);
    assert.ok(result.message, `${expected.label} says what happened`);
    assert.equal(JSON.stringify([...table(CORE_TABLES.USERS)]), before, expected.label);
    assert.equal(auditEntries().length, 0, expected.label);
  }

  reset();
  table(CORE_TABLES.VOTES).set('stub-1', { $id: 'stub-1', ticketStubId: 'stub-1', boothId: 'booth-1', scannedByUserId: 'lead' });
  const votesBefore = JSON.stringify([...table(CORE_TABLES.VOTES)]);
  const leadToken = tokenFor('lead');
  assert.equal((await changeEmail('lead', '  Lead.Fixed@Example.test ')).status, 200, 'the lead email can be corrected');
  const lead = table(CORE_TABLES.USERS).get('lead');
  assert.deepEqual([lead?.email, lead?.fullName, lead?.boothId, lead?.role, lead?.passwordHash], ['lead.fixed@example.test', 'Name lead', 'booth-1', 'EXHIBITOR', passwordHash]);
  assert.equal(JSON.stringify([...table(CORE_TABLES.VOTES)]), votesBefore, 'votes are untouched');
  assert.equal(table(CORE_TABLES.BOOTH_AWARD_TALLIES).size, 0, 'tallies are untouched');

  const entries = auditEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].action, 'ADMIN_BOOTH_MEMBER_EMAIL');
  assert.deepEqual(JSON.parse(String(entries[0].details)), {
    boothId: 'booth-1', boothCode: 'CS-01', userId: 'lead', previousEmail: 'lead@example.test', email: 'lead.fixed@example.test', fullName: 'Name lead',
  });

  sessionToken = leadToken;
  assert.equal(await getCurrentUser(), null, 'the open session stops on the next request');
  const login = (email: string) => signIn(new Request('http://localhost/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'right-password' }) }));
  assert.equal((await login('lead@example.test')).status, 401);
  assert.equal((await login('lead.fixed@example.test')).status, 200, 'the password stays the same');

  // An unchanged email must leave no claim behind, which would block the next real change
  actAs('admin');
  const auditCount = auditEntries().length;
  assert.equal((await changeEmail('mate', 'mate@example.test')).status, 200);
  assert.equal(auditEntries().length, auditCount);
  assert.equal((await changeEmail('mate', 'mate.new@example.test')).status, 200);
  assert.equal((await changeEmail('mate', 'mate.newer@example.test')).status, 200, 'an email can be changed twice');
  console.log('PASS an admin corrects a booth email: one audit entry, old sign-in stops, votes untouched.');
}

async function main(): Promise<void> {

  await testOnlyAdmin();
  await testList();
  await testRefusals();
  await testRemoval();
  await testTwoAdmins();
  await testReassignedDuringRemoval();
  await testEmailChange();
}

main().catch((error: unknown) => {
  console.error('FAIL test-booth-member-removal', error);
  process.exitCode = 1;
});
