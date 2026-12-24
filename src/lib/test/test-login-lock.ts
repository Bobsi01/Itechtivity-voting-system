import assert from 'node:assert/strict';
import { mock } from 'node:test';
import bcrypt from 'bcryptjs';
import { TablesDB } from 'node-appwrite';

process.env.NEXTAUTH_SECRET = 'isolated-login-lock-session-secret-value';
process.env.APPWRITE_API_KEY = 'isolated-login-lock-test-key';
process.env.APPWRITE_ENDPOINT = 'https://login-lock.invalid/v1';

// The shared limiter captures Date.now when it is built, so the fake clock goes in first.
let now = Date.parse('2026-12-24T08:00:00.000Z');
Date.now = () => now;

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { POST: signIn } = require('../../app/api/auth/login/route') as typeof import('../../app/api/auth/login/route');

const account = {
  $id: 'user-login-lock',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'desk@example.test',
  fullName: 'Login Lock',
  role: 'REGISTRATION' as const,
  boothId: null,
  passwordHash: bcrypt.hashSync('right-password', 4),
};

const tablesDB = getTablesDB();
mock.method(tablesDB, 'listRows', async (params: { queries?: string[] }) => ({
  total: 0,
  rows: (params.queries ?? []).some((query) => query.includes(account.email)) ? [account] : [],
}));
mock.method(tablesDB, 'createRow', async () => ({}));
mock.method(TablesDB.prototype, 'createRow', async () => ({}));
mock.method(TablesDB.prototype, 'upsertRow', async () => ({}));
mock.method(headers, 'cookies', async () => ({ set: () => undefined }));

function attempt(ip: string, email: string, password = 'wrong-password'): Promise<Response> {

  return signIn(new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip },
    body: JSON.stringify({ email, password }),
  }));
}

async function assertLocked(response: Response): Promise<void> {

  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '120', 'the lock lasts 2 minutes');
  const body = await response.json() as { error: string };
  assert.equal(body.error, 'TOO_MANY_ATTEMPTS');
}

async function testAddressLock(): Promise<void> {

  for (let index = 0; index < 5; index += 1) {
    assert.equal((await attempt('10.0.0.1', `nobody${index}@example.test`)).status, 401);
  }
  await assertLocked(await attempt('10.0.0.1', account.email, 'right-password'));

  now += 119_000;
  assert.equal((await attempt('10.0.0.1', account.email, 'right-password')).status, 429);
  now += 1_000;
  assert.equal((await attempt('10.0.0.1', account.email, 'right-password')).status, 200);
}

async function testEmailLock(): Promise<void> {

  for (let index = 0; index < 8; index += 1) {
    assert.equal((await attempt(`10.0.1.${index}`, 'target@example.test')).status, 401);
  }
  await assertLocked(await attempt('10.0.1.99', 'target@example.test'));

  now += 120_000;
  assert.equal((await attempt('10.0.1.99', 'target@example.test')).status, 401);
}

async function testSuccessResets(): Promise<void> {

  for (let index = 0; index < 4; index += 1) {
    assert.equal((await attempt('10.0.2.1', account.email)).status, 401);
  }
  assert.equal((await attempt('10.0.2.1', account.email, 'right-password')).status, 200);
  for (let index = 0; index < 5; index += 1) {
    assert.equal((await attempt('10.0.2.1', account.email)).status, 401);
  }
  assert.equal((await attempt('10.0.2.1', account.email)).status, 429);
}

async function main(): Promise<void> {

  await testAddressLock();
  await testEmailLock();
  await testSuccessResets();
  console.log('PASS sign-in lock: 5 per address and 8 per email, 2 minute window, reset on success.');
}

main().catch((error: unknown) => {
  console.error('FAIL test-login-lock', error);
  process.exitCode = 1;
});
