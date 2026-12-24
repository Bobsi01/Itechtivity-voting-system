import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { TablesDB } from 'node-appwrite';

process.env.NEXTAUTH_SECRET = 'isolated-admin-writes-session-secret-value';
process.env.APPWRITE_API_KEY = 'isolated-admin-writes-test-key';
process.env.APPWRITE_ENDPOINT = 'https://admin-writes.invalid/v1';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { POST: saveBooth } = require('../../app/api/admin/booths/route') as typeof import('../../app/api/admin/booths/route');
const { POST: saveConfig } = require('../../app/api/admin/config/route') as typeof import('../../app/api/admin/config/route');
const { POST: addProgram, PATCH: editProgram, DELETE: removeProgram } = require('../../app/api/admin/programs/route') as typeof import('../../app/api/admin/programs/route');

const account = {
  $id: 'user-admin-writes',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'admin@example.test',
  fullName: 'Admin Writes',
  role: 'ADMIN' as const,
  boothId: null,
};

const existingBooth = {
  $id: 'booth-existing',
  code: 'QA-99',
  projectTitle: 'Original title',
  capstoneCategory: 'Security',
  programCode: null,
  teamMembers: 'Santos',
  tableNumber: 'Booth-99',
  mapSlot: 'BOX-10',
  logoUrl: 'data:image/png;base64,AAAA',
};

const awards = [1, 2, 3, 4, 5, 6].map((slotNumber) => ({
  $id: `award-${slotNumber}`,
  slotNumber,
  title: `Award ${slotNumber}`,
}));

interface Write {
  method: string;
  tableId: string;
  data: Record<string, unknown>;
}

const programs = [
  { $id: 'program-cs', code: 'BSCS', name: 'BS in Computer Science', isActive: true, order: 1 },
  { $id: 'program-it', code: 'BSIT', name: 'BS in Information Technology', isActive: true, order: 2 },
];

let writes: Write[] = [];
let boothCreateError: unknown = null;

function listFor(tableId: string, queries: string[]): Array<Record<string, unknown>> {

  if (tableId === CORE_TABLES.AWARDS) return awards;
  const isFiltered = queries.some((query) => query.includes('"equal"'));
  if (tableId === CORE_TABLES.BOOTHS) {
    return !isFiltered || queries.some((query) => query.includes('"QA-99"')) ? [existingBooth] : [];
  }
  if (tableId === CORE_TABLES.ACADEMIC_PROGRAMS && !isFiltered) return programs;
  return [];
}

function recordWrite(method: string) {

  return async (params: { tableId: string; data: Record<string, unknown> }) => {
    if (method === 'create' && params.tableId === CORE_TABLES.BOOTHS && boothCreateError) throw boothCreateError;
    writes.push({ method, tableId: params.tableId, data: params.data });
    return { $id: 'row', ...params.data };
  };
}

const tablesDB = getTablesDB();
mock.method(tablesDB, 'getRow', async (params: { tableId: string; rowId: string }) => {
  if (params.tableId === CORE_TABLES.USERS) return account;
  if (params.tableId === CORE_TABLES.ACADEMIC_PROGRAMS) {
    const program = programs.find((row) => row.$id === params.rowId);
    if (program) return program;
  }
  return { $id: 'singleton', isAwardsLocked: false, isVotingOpen: true, isRegistrationOpen: true };
});
mock.method(tablesDB, 'deleteRow', async (params: { tableId: string }) => {
  writes.push({ method: 'delete', tableId: params.tableId, data: {} });
  return {};
});
mock.method(tablesDB, 'listRows', async (params: { tableId: string; queries?: string[] }) => ({ total: 0, rows: listFor(params.tableId, params.queries ?? []) }));
mock.method(tablesDB, 'createTransaction', async () => ({ $id: 'tx-admin' }));
mock.method(tablesDB, 'updateTransaction', async () => ({ $id: 'tx-admin' }));
mock.method(tablesDB, 'createRow', recordWrite('create'));
mock.method(tablesDB, 'updateRow', recordWrite('update'));
mock.method(TablesDB.prototype, 'createRow', async () => ({}));
mock.method(TablesDB.prototype, 'upsertRow', async () => ({}));
mock.method(headers, 'cookies', async () => ({
  get: (name: string) => name === 'itech2027_session'
    ? { value: signSession({ userId: account.$id, email: account.email, fullName: account.fullName, role: account.role, boothId: null, accountVersion: account.$updatedAt }) }
    : undefined,
}));

async function post(route: (request: Request) => Promise<Response>, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {

  writes = [];
  const response = await route(new Request('http://localhost/api/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

const boothWrites = () => writes.filter((write) => write.tableId === CORE_TABLES.BOOTHS);
const boothBody = (changes: Record<string, unknown>) => ({ projectTitle: 'New title', capstoneCategory: 'Security', ...changes });

async function testBooths(): Promise<void> {

  const duplicate = await post(saveBooth, boothBody({ intent: 'create', code: 'qa-99' }));
  assert.equal(duplicate.status, 409, 'Add booth must not replace an existing booth');
  assert.equal(duplicate.body.error, 'BOOTH_CODE_EXISTS');
  assert.equal(duplicate.body.message, 'Booth QA-99 already exists. Edit it from the list instead.');
  assert.equal(writes.length, 0, 'a refused add writes nothing');

  const created = await post(saveBooth, boothBody({ intent: 'create', code: 'QA-50', mapSlot: 'BOX-52' }));
  assert.equal(created.status, 200);
  assert.deepEqual(boothWrites().map((write) => [write.method, write.data.mapSlot]), [['create', 'BOX-52']]);

  // Two admins adding the same code at once: the second fails on the unique index
  boothCreateError = Object.assign(new Error('unique'), { code: 409, type: 'row_unique_constraint_violation' });
  const raced = await post(saveBooth, boothBody({ intent: 'create', code: 'QA-50' }));
  boothCreateError = null;
  assert.equal(raced.status, 409);
  assert.equal(raced.body.error, 'BOOTH_CODE_EXISTS');

  const missing = await post(saveBooth, boothBody({ intent: 'update', code: 'QA-77' }));
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, 'BOOTH_NOT_FOUND');
  assert.equal(writes.length, 0);

  const updated = await post(saveBooth, boothBody({ intent: 'update', code: 'QA-99', logoUrl: '' }));
  assert.equal(updated.status, 200);
  const audit = writes.find((write) => write.tableId === CORE_TABLES.AUDIT_LOGS);
  const details = JSON.stringify(audit?.data);
  for (const previous of ['Original title', 'Santos', 'Booth-99', 'BOX-10']) {
    assert.ok(details.includes(previous), `the audit entry keeps the previous value ${previous}`);
  }
  assert.ok(!details.includes('data:image'), 'the audit entry leaves the logo out');

  for (const [reason, body] of [
    ['no intent', boothBody({ code: 'QA-50' })],
    ['slot off the map', boothBody({ intent: 'create', code: 'QA-50', mapSlot: 'BOX-53' })],
    ['script logo', boothBody({ intent: 'create', code: 'QA-50', logoUrl: 'javascript:alert(1)' })],
  ] as const) {
    assert.equal((await post(saveBooth, body)).status, 400, reason);
  }

  console.log('PASS booth saves: add never replaces, edit needs an existing booth, 52 slots.');
}

async function testSharedTable(): Promise<void> {

  const shared = await post(saveBooth, boothBody({ intent: 'create', code: 'QA-50', tableNumber: ' booth-99 ' }));
  assert.equal(shared.status, 200, 'sharing a table is allowed');
  assert.equal(shared.body.warning, 'QA-99 also uses table booth-99.');
  assert.equal(boothWrites().length, 1);

  const ownTable = await post(saveBooth, boothBody({ intent: 'update', code: 'QA-99', tableNumber: 'Booth-99' }));
  assert.equal(ownTable.status, 200);
  assert.equal(ownTable.body.warning, undefined, 'a booth does not share a table with itself');

  const free = await post(saveBooth, boothBody({ intent: 'create', code: 'QA-50', tableNumber: 'Booth-50' }));
  assert.equal(free.body.warning, undefined);

  console.log('PASS booth saves: a shared table number is saved with a warning.');
}

async function testProgramNames(): Promise<void> {

  const added = await post(addProgram, { code: 'QAT', name: '  bs in computer science ' });
  assert.equal(added.status, 400);
  assert.equal(added.body.error, 'PROGRAM_NAME_ALREADY_EXISTS');
  assert.equal(writes.length, 0, 'a refused program writes nothing');

  const renamed = await post(editProgram, { id: 'program-it', name: 'BS IN COMPUTER SCIENCE' });
  assert.equal(renamed.status, 400);
  assert.equal(renamed.body.error, 'PROGRAM_NAME_ALREADY_EXISTS');
  assert.equal(writes.length, 0, 'a refused rename writes nothing');

  const recased = await post(editProgram, { id: 'program-cs', name: 'BS in computer science' });
  assert.equal(recased.status, 200, 'a program may keep its own name');

  const unique = await post(addProgram, { code: 'QAT', name: 'BS in Quality Assurance' });
  assert.equal(unique.status, 200);

  console.log('PASS programs: a repeated name is refused on add and rename.');
}

async function testProgramRemoval(): Promise<void> {

  writes = [];
  const removed = await removeProgram(new Request('http://localhost/api/admin/programs?id=program-it', { method: 'DELETE' }));
  assert.equal(removed.status, 200);
  const audit = writes.find((write) => write.tableId === CORE_TABLES.AUDIT_LOGS);
  assert.deepEqual(JSON.parse(String(audit?.data.details)), {
    programId: 'program-it',
    code: 'BSIT',
    name: 'BS in Information Technology',
    deleted: true,
  });
  assert.ok(String(audit?.data.summary).includes('BSIT (BS in Information Technology)'), 'the entry names the removed program');

  console.log('PASS programs: the audit entry names the removed program.');
}

async function testAwardTitles(): Promise<void> {

  const duplicate = await post(saveConfig, { awardUpdates: [{ slotNumber: 2, title: ' award  1 ' }] });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, 'DUPLICATE_AWARD_TITLE');
  assert.equal(writes.length, 0, 'a refused title change writes nothing');

  const swapped = await post(saveConfig, { awardUpdates: [{ slotNumber: 1, title: 'Award 2' }, { slotNumber: 2, title: 'Award 1' }] });
  assert.equal(swapped.status, 200, 'swapping two titles ends with unique titles');
  assert.equal(writes.filter((write) => write.tableId === CORE_TABLES.AWARDS).length, 2);

  const repeatedSlot = await post(saveConfig, { awardUpdates: [{ slotNumber: 1, title: 'First' }, { slotNumber: 1, title: 'Second' }] });
  assert.equal(repeatedSlot.status, 400, 'one slot cannot get two titles in one save');

  console.log('PASS award titles: duplicates refused, swaps allowed.');
}

testBooths()
  .then(testSharedTable)
  .then(testProgramNames)
  .then(testProgramRemoval)
  .then(testAwardTitles)
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error('FAIL test-admin-writes', error);
    process.exit(1);
  });
