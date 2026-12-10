import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mock } from 'node:test';
import { NextRequest } from 'next/server';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  LIST_PAGE_SIZE,
  getTablesDB,
  listAllRows,
  readEventConfigRow,
} from '../db/tablesdb';
import { middleware } from '../../middleware';

interface ListCall {
  queries?: string[];
  total?: boolean;
}

const tablesDB = getTablesDB();

function makeRows(count: number, offset: number) {

  return Array.from({ length: count }, (_, index) => ({ $id: `row-${offset + index}` }));
}

async function testListAllRowsSkipsTotals(): Promise<void> {

  const calls: ListCall[] = [];
  const listSpy = mock.method(tablesDB, 'listRows', async (params: ListCall) => {

    calls.push(params);
    const rows = calls.length === 1 ? makeRows(LIST_PAGE_SIZE, 0) : makeRows(3, LIST_PAGE_SIZE);
    return { total: 0, rows };
  });

  const rows = await listAllRows(CORE_TABLES.BOOTHS);
  listSpy.mock.restore();

  assert.equal(rows.length, LIST_PAGE_SIZE + 3);
  assert.equal(calls.length, 2, 'a short second page ends pagination');
  for (const call of calls) {
    assert.equal(call.total, false, 'every page skips the count query');
    assert.ok(call.queries?.includes(Query.limit(LIST_PAGE_SIZE)));
  }
  assert.ok(calls[1].queries?.includes(Query.cursorAfter(`row-${LIST_PAGE_SIZE - 1}`)));
}

async function testEventConfigReadsSingleton(): Promise<void> {

  let getCalls = 0;
  let listCalls = 0;
  const getSpy = mock.method(tablesDB, 'getRow', async () => {

    getCalls += 1;
    return { $id: 'singleton', isVotingOpen: true };
  });
  const listSpy = mock.method(tablesDB, 'listRows', async () => {

    listCalls += 1;
    return { total: 0, rows: [] };
  });

  const config = await readEventConfigRow(tablesDB, 'itech2027-core');
  assert.equal(config?.$id, 'singleton');
  assert.equal(getCalls, 1);
  assert.equal(listCalls, 0);

  getSpy.mock.restore();
  listSpy.mock.restore();

  const missingSpy = mock.method(tablesDB, 'getRow', async () => {

    getCalls += 1;
    throw { code: 404 };
  });
  let fallbackParams: ListCall | null = null;
  const fallbackSpy = mock.method(tablesDB, 'listRows', async (params: ListCall) => {

    listCalls += 1;
    fallbackParams = params;
    return { total: 0, rows: [{ $id: 'legacy-config' }] };
  });

  const legacy = await readEventConfigRow(tablesDB, 'itech2027-core');
  missingSpy.mock.restore();
  fallbackSpy.mock.restore();

  assert.equal(legacy?.$id, 'legacy-config');
  assert.equal(listCalls, 1, 'falls back to the first row when the singleton is missing');
  assert.equal((fallbackParams as ListCall | null)?.total, false);
}

function signEdgeSession(secret: string): string {

  const payload = Buffer.from(JSON.stringify({ role: 'ADMIN', expiresAt: Date.now() + 60_000 })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

async function testMiddlewareReusesSigningKey(): Promise<void> {

  const secret = 'isolated-middleware-signing-key-cache-secret';
  process.env.NEXTAUTH_SECRET = secret;
  const importSpy = mock.method(crypto.subtle, 'importKey');
  const cookie = `itech2027_session=${signEdgeSession(secret)}`;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await middleware(new NextRequest('http://localhost/api/admin/stats', {
      headers: { cookie },
    }));
    assert.notEqual(response.status, 401, 'a valid session passes the perimeter');
  }

  assert.equal(importSpy.mock.callCount(), 1, 'the HMAC key is imported once per secret');
  importSpy.mock.restore();
}

async function main(): Promise<void> {

  await testListAllRowsSkipsTotals();
  await testEventConfigReadsSingleton();
  await testMiddlewareReusesSigningKey();
  console.log('PASS test-list-hygiene');
}

main().catch((error: unknown) => {
  console.error('FAIL test-list-hygiene', error);
  process.exit(1);
});
