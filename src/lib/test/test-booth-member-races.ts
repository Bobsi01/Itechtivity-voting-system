import '@/lib/test/isolated-env';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Query } from 'node-appwrite';
import {
  type BoothRow,
  type UserRow,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  Role,
} from '@/lib/db/tablesdb';
import { getCurrentUser, signSession } from '@/lib/auth/session';
import { rateLimiter } from '@/lib/security/rate-limiter';
import { DELETE as removeMember, GET as listMembers, PATCH as patchMember } from '@/app/api/admin/booths/members/route';
import { POST as saveBooth } from '@/app/api/admin/booths/route';
import { POST as signIn } from '@/app/api/auth/login/route';

// Proves account removal against a real TablesDB; test-booth-member-removal.ts only models it.

const RACES = 12;
const PASSWORD = 'qa-member-password';

const tablesDB = getTablesDB();
const databaseId = getCoreDatabaseId();
const runId = Date.now().toString(36);
const startedAt = new Date().toISOString();
const homeId = `qa-member-home-${runId}`;
const otherId = `qa-member-other-${runId}`;
const HOME_CODE = 'QA-97';
const OTHER_CODE = 'QA-98';

let sessionToken = '';
let isQuiet = false;
const userIds: string[] = [];

const nextHeaders = require('next/headers') as { cookies: unknown };
nextHeaders.cookies = async () => ({
  get: (name: string) => (name === 'itech2027_session' ? { value: sessionToken } : undefined),
  set: () => undefined,
  delete: () => undefined,
});
rateLimiter.check = () => ({ allowed: true });
// The local catalog cache only exists inside Next, so its reset is not available here
const nextCache = require('next/cache') as { revalidateTag: unknown };
nextCache.revalidateTag = () => { isQuiet = true; };

const tokenFor = (user: UserRow) => signSession({
  userId: user.$id, email: user.email, fullName: user.fullName, role: user.role, boothId: user.boothId, accountVersion: user.$updatedAt,
});

async function addMember(label: string, boothId: string): Promise<UserRow> {

  const id = `qa-member-${label}-${runId}`;
  userIds.push(id);
  return tablesDB.createRow<UserRow>({
    databaseId, tableId: CORE_TABLES.USERS, rowId: id,
    data: { email: `qa.${label}.${runId}@example.test`, fullName: `QA ${label}`, passwordHash: bcrypt.hashSync(PASSWORD, 4), role: Role.EXHIBITOR, boothId },
  });
}

async function remove(userId: string, boothId = homeId) {

  const response = await removeMember(new Request('http://localhost/api/admin/booths/members', {
    method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ boothId, userId }),
  }));
  const body = await response.json() as { error?: string };
  return { status: response.status, error: body.error };
}

async function moveToOtherBooth(member: UserRow) {

  const response = await saveBooth(new Request('http://localhost/api/admin/booths', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      intent: 'update', code: OTHER_CODE, projectTitle: '[QA-TEST] Other booth', capstoneCategory: 'QA', exhibitorEmail: member.email, exhibitorName: member.fullName,
    }),
  }));
  const body = await response.json() as { error?: string; details?: unknown };
  return { status: response.status, error: body.error };
}

async function trySignIn(email: string): Promise<number> {

  return (await signIn(new Request('http://localhost/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: PASSWORD }) }))).status;
}

async function countRemovals(userId: string): Promise<number> {

  const rows = await listAllRows(CORE_TABLES.AUDIT_LOGS, [
    Query.equal('action', 'ADMIN_BOOTH_MEMBER_REMOVE'), Query.greaterThanEqual('$createdAt', startedAt),
  ]) as unknown as Array<{ details?: string | null }>;
  return rows.filter((row) => row.details?.includes(`"${userId}"`)).length;
}

const findUser = async (id: string) => (await listAllRows<UserRow>(CORE_TABLES.USERS, [Query.equal('$id', id)]))[0];

async function testRemoval(adminToken: string, lead: UserRow, staff: UserRow): Promise<void> {

  const member = await addMember('plain', homeId);
  const memberToken = tokenFor(member);
  assert.equal(await trySignIn(member.email), 200);

  const listed = await (await listMembers(new Request(`http://localhost/api/admin/booths/members?boothId=${homeId}`))).json() as { members: Array<{ id: string; isLead: boolean }> };
  assert.deepEqual(listed.members.map(({ id, isLead }) => [id, isLead]), [[lead.$id, true], [member.$id, false]]);

  sessionToken = memberToken;
  assert.ok(await getCurrentUser(), 'the member is signed in before the removal');
  assert.equal((await remove(member.$id)).status, 403, 'a booth account cannot remove anyone');
  sessionToken = adminToken;

  assert.equal((await remove(lead.$id)).error, 'LEAD_ACCOUNT_PROTECTED');
  assert.equal((await remove(staff.$id)).error, 'STAFF_ACCOUNT_PROTECTED');
  assert.equal((await remove(member.$id, otherId)).error, 'ACCOUNT_NOT_ON_BOOTH');

  assert.equal((await remove(member.$id)).status, 200);
  assert.equal(await findUser(member.$id), undefined);
  assert.equal(await countRemovals(member.$id), 1);
  assert.equal((await remove(member.$id)).error, 'ACCOUNT_NOT_FOUND');

  sessionToken = memberToken;
  assert.equal(await getCurrentUser(), null, 'the open session ends at once');
  sessionToken = adminToken;
  assert.equal(await trySignIn(member.email), 401);

  await tablesDB.createRow<UserRow>({
    databaseId, tableId: CORE_TABLES.USERS, rowId: `${member.$id}-again`,
    data: { email: member.email, fullName: member.fullName, passwordHash: member.passwordHash, role: Role.EXHIBITOR, boothId: homeId },
  });
  userIds.push(`${member.$id}-again`);
  assert.equal(await trySignIn(member.email), 200);
  console.log('PASS removal: signed out at once, sign-in refused, audited once, email usable again, lead and staff protected.');
}

async function testTwoAdminsAtOnce(): Promise<void> {

  await Promise.all(Array.from({ length: RACES }, async (_, index) => {
    const member = await addMember(`twice${index}`, homeId);
    const results = await Promise.all([remove(member.$id), remove(member.$id)]);
    assert.deepEqual(results.map((result) => result.status).filter((status) => status === 200).length, 1, `one removal succeeds: ${JSON.stringify(results)}`);
    assert.ok(results.every((result) => [200, 404, 409].includes(result.status)), JSON.stringify(results));
    assert.equal(await countRemovals(member.$id), 1);
  }));
  console.log(`PASS ${RACES} double removals: one succeeds, one is told, one audit entry each.`);
}

async function testRemovalAgainstMove(): Promise<void> {

  let removedCount = 0;
  let movedCount = 0;
  for (let index = 0; index < RACES; index += 1) {
    const member = await addMember(`move${index}`, homeId);
    // Saving a booth takes longer than a removal, so the removal is held back by up to 320 ms
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
    const [removal, move] = await Promise.all([
      wait((index % 6) * 80 - 80).then(() => remove(member.$id)),
      wait(80 - (index % 6) * 80).then(() => moveToOtherBooth(member)),
    ]);
    assert.ok(removal.status < 500 && move.status < 500, `no server error: ${JSON.stringify({ removal, move })}`);

    const byEmail = await listAllRows<UserRow>(CORE_TABLES.USERS, [Query.equal('email', member.email)]);
    userIds.push(...byEmail.map((row) => row.$id));
    if (removal.status === 200) {
      removedCount += 1;
      assert.equal(await findUser(member.$id), undefined, 'a removed row stays removed');
      assert.equal(await countRemovals(member.$id), 1);
    } else {
      movedCount += 1;
      assert.equal(byEmail[0]?.boothId, otherId, 'a refused removal leaves the moved account');
      assert.equal(await countRemovals(member.$id), 0);
    }
  }
  assert.ok(removedCount > 0 && movedCount > 0, `both orders must happen, removed ${removedCount} moved ${movedCount}`);
  console.log(`PASS ${RACES} removals racing a move to another booth: ${removedCount} removed, ${movedCount} moved, never both.`);
}

async function testRepeatedSaves(): Promise<void> {

  const member = await addMember('repeat', otherId);
  const save = async (fullName: string) => {

    const { status, error } = await moveToOtherBooth({ ...member, fullName });
    assert.equal(status, 200, `a booth can be saved again and again: ${error}`);
    return findUser(member.$id);
  };

  const before = await save(member.fullName);
  const after = await save(member.fullName);
  assert.equal(after.$updatedAt, before.$updatedAt, 'a save that leaves the account alone keeps its sessions');

  assert.equal((await save('QA renamed')).fullName, 'QA renamed');
  assert.equal((await save(member.fullName)).fullName, member.fullName);
  await save(member.fullName);
  console.log('PASS repeated booth saves, with and without a change to the account.');
}

async function changeEmail(userId: string, email: string) {

  const response = await patchMember(new Request('http://localhost/api/admin/booths/members', {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ boothId: homeId, userId, email }),
  }));
  const body = await response.json() as { error?: string };
  return { status: response.status, error: body.error };
}

async function testEmailChange(lead: UserRow): Promise<void> {

  const corrected = `qa.lead.fixed.${runId}@example.test`;
  assert.equal((await changeEmail(lead.$id, corrected)).status, 200);
  assert.deepEqual([await trySignIn(lead.email), await trySignIn(corrected)], [401, 200], 'only the new email signs in');
  assert.equal((await changeEmail(lead.$id, lead.email)).status, 200, 'and it can be changed back');

  // Two accounts asking for the same new email at once: the unique index lets one have it
  await Promise.all(Array.from({ length: RACES / 2 }, async (_, index) => {
    const [first, second] = [await addMember(`mailA${index}`, homeId), await addMember(`mailB${index}`, homeId)];
    const wanted = `qa.wanted${index}.${runId}@example.test`;
    const results = await Promise.all([changeEmail(first.$id, wanted), changeEmail(second.$id, wanted)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409], JSON.stringify(results));
    assert.equal((await listAllRows<UserRow>(CORE_TABLES.USERS, [Query.equal('email', wanted)])).length, 1);
  }));

  let removedCount = 0;
  let changedCount = 0;
  for (let index = 0; index < RACES; index += 1) {
    const member = await addMember(`mail${index}`, homeId);
    // Negative lead starts the removal first, positive lead starts the email change first
    const lead = (index % 6) * 80 - 200;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
    const [change, removal] = await Promise.all([
      wait(-lead).then(() => changeEmail(member.$id, `qa.moved${index}.${runId}@example.test`)),
      wait(lead).then(() => remove(member.$id)),
    ]);
    assert.ok(change.status < 500 && removal.status < 500, JSON.stringify({ change, removal }));
    const left = await findUser(member.$id);
    assert.equal(left === undefined, removal.status === 200, 'a removed account never comes back with a new email');
    if (!left) removedCount += 1;
    if (change.status === 200) changedCount += 1;
  }
  assert.ok(changedCount > 0 && changedCount < RACES, `both orders must happen, changed ${changedCount}`);
  console.log(`PASS email changes: lead corrected, one winner per email, ${RACES} raced a removal (${changedCount} changed first, ${removedCount} removed) with none revived.`);
}

async function main(): Promise<void> {

  const [admins, staffRows, taken] = await Promise.all([
    listAllRows<UserRow>(CORE_TABLES.USERS, [Query.equal('role', Role.ADMIN)]),
    listAllRows<UserRow>(CORE_TABLES.USERS, [Query.equal('role', Role.REGISTRATION)]),
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.equal('code', [HOME_CODE, OTHER_CODE])]),
  ]);
  assert.ok(admins[0] && staffRows[0], 'seed the local database first');
  assert.equal(taken.length, 0, `booths ${HOME_CODE} and ${OTHER_CODE} must be free`);
  const adminToken = tokenFor(admins[0]);
  sessionToken = adminToken;

  try {
    for (const [rowId, code] of [[homeId, HOME_CODE], [otherId, OTHER_CODE]]) {
      await tablesDB.createRow({ databaseId, tableId: CORE_TABLES.BOOTHS, rowId, data: { code, projectTitle: '[QA-TEST] Members', capstoneCategory: 'QA' } });
    }
    const lead = await addMember('lead', homeId);
    await testRepeatedSaves();
    await testRemoval(adminToken, lead, staffRows[0]);
    await testTwoAdminsAtOnce();
    await testRemovalAgainstMove();
    await testEmailChange(lead);
    assert.ok(isQuiet, 'the booth form was exercised');
  } finally {
    const drop = (tableId: string, queries: string[]) => tablesDB.deleteRows({ databaseId, tableId, queries });
    await drop(CORE_TABLES.USERS, [Query.equal('$id', [...new Set(userIds)])]);
    await drop(CORE_TABLES.BOOTHS, [Query.equal('$id', [homeId, otherId])]);
    await drop(CORE_TABLES.IDEMPOTENCY_LOGS, [Query.greaterThanEqual('$createdAt', startedAt)]);
    await drop(CORE_TABLES.AUDIT_LOGS, [Query.equal('resource', ['BOOTHS', 'AUTH']), Query.greaterThanEqual('$createdAt', startedAt)]);
  }
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error('FAIL test-booth-member-races', error);
  process.exit(1);
});
