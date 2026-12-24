import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { NextRequest } from 'next/server';
import { getTablesDB } from '../db/tablesdb';
import { signSession } from '../auth/session';
import { encodeStubPayload } from '../crypto/stub-tokens';
import { POST } from '../../app/api/vote/route';
import { middleware } from '../../middleware';

// Only a booth account records votes. An administrator changes them only by voiding a card,
// so both layers must refuse every other role before any database read.

process.env.NEXTAUTH_SECRET = 'isolated-vote-roles-session-secret-value';
process.env.EVENT_HMAC_SECRET = 'isolated-vote-roles-qr-signature-secret';

const BOOTH_ID = 'booth-roles-01';
const ROLES = ['ADMIN', 'PRODUCTION', 'REGISTRATION', 'EXHIBITOR'] as const;
type Role = (typeof ROLES)[number];

function createToken(role: Role, boothId: string | null): string {

  return signSession({
    userId: `user-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@example.test`,
    fullName: 'Vote Roles Test',
    role,
    boothId,
    accountVersion: '2026-12-24T00:00:00.000Z',
  });
}

let currentToken = '';
let databaseCalls = 0;
const tablesDB = getTablesDB();
const refuseDatabase = async () => {

  databaseCalls += 1;
  throw { code: 404 };
};
const headers = require('next/headers') as typeof import('next/headers');
const spies = [
  mock.method(tablesDB, 'getRow', refuseDatabase),
  mock.method(tablesDB, 'listRows', refuseDatabase),
  mock.method(tablesDB, 'createTransaction', refuseDatabase),
  mock.method(headers, 'cookies', async () => ({
    get: (name: string) => (name === 'itech2027_session' ? { value: currentToken } : undefined),
  })),
];

async function submitVote(role: Role, boothId: string | null): Promise<{ status: number; error: string }> {

  currentToken = createToken(role, boothId);
  const qrPayload = encodeStubPayload('B27-ROLES-0001-S1', 1, process.env.EVENT_HMAC_SECRET as string);
  const response = await POST(new Request('http://localhost/api/vote', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `vote-roles-${role}` },
    body: JSON.stringify({ qrPayload, boothId: BOOTH_ID }),
  }));
  const body = await response.json() as { error: string };
  return { status: response.status, error: body.error };
}

async function passPerimeter(path: string, role: Role): Promise<Response> {

  return middleware(new NextRequest(`http://localhost${path}`, {
    headers: { cookie: `itech2027_session=${createToken(role, role === 'EXHIBITOR' ? BOOTH_ID : null)}` },
  }));
}

async function main(): Promise<void> {

  // An administrator account that also carries a booth ID is still an administrator.
  for (const [role, boothId] of [['ADMIN', null], ['ADMIN', BOOTH_ID], ['PRODUCTION', null], ['REGISTRATION', null]] as const) {
    assert.deepEqual(await submitVote(role, boothId), { status: 403, error: 'FORBIDDEN_ROLE' }, `${role} ${boothId}`);
  }
  assert.equal(databaseCalls, 0, 'a refused role never reaches the database');

  // The booth's own account passes the role and booth checks and only then fails the live account read.
  assert.deepEqual(await submitVote('EXHIBITOR', BOOTH_ID), { status: 401, error: 'UNAUTHENTICATED' });
  assert.equal(databaseCalls, 1);
  assert.deepEqual(await submitVote('EXHIBITOR', 'booth-roles-02'), { status: 403, error: 'FORBIDDEN_BOOTH_MISMATCH' });
  assert.deepEqual(await submitVote('EXHIBITOR', null), { status: 403, error: 'FORBIDDEN_BOOTH_MISMATCH' });
  assert.equal(databaseCalls, 1);
  console.log('PASS /api/vote takes votes from booth accounts only, for their own booth.');

  for (const role of ROLES) {
    const expected = role === 'EXHIBITOR' ? 200 : 403;
    assert.equal((await passPerimeter('/api/vote', role)).status, expected, `perimeter /api/vote as ${role}`);
  }
  for (const path of ['/exhibitor', '/api/booths', '/admin', '/api/admin/cards']) {
    assert.equal((await passPerimeter(path, 'ADMIN')).status, 200, `an administrator still opens ${path}`);
  }
  console.log('PASS the perimeter refuses votes from administrators and leaves their other pages open.');
}

main().catch((error: unknown) => {
  console.error('FAIL test-vote-roles', error);
  process.exitCode = 1;
}).finally(() => {
  for (const spy of spies) spy.mock.restore();
});
