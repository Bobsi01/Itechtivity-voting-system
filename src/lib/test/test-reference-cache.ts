import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { getTablesDB } from '../db/tablesdb';
import { getAwardsCached, invalidateReferenceData } from '../cache/reference-data';

async function main(): Promise<void> {

  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let listCalls = 0;
  const listSpy = mock.method(getTablesDB(), 'listRows', async () => {

    listCalls += 1;
    return { total: 0, rows: [{ $id: 'award-1', slotNumber: 1, title: "People's Choice", isActive: true }] };
  });

  const [first, second] = await Promise.all([getAwardsCached(), getAwardsCached()]);
  await getAwardsCached();
  assert.equal(listCalls, 1, 'concurrent and repeated reads share one database call');
  assert.equal(first, second);

  invalidateReferenceData();
  await getAwardsCached();
  assert.equal(listCalls, 2, 'invalidation forces a fresh read');

  mock.timers.tick(30_001);
  await getAwardsCached();
  assert.equal(listCalls, 3, 'the memo expires after 30 s');

  listSpy.mock.restore();
  const failingSpy = mock.method(getTablesDB(), 'listRows', async () => {

    listCalls += 1;
    throw new Error('database unavailable');
  });
  invalidateReferenceData();
  await assert.rejects(getAwardsCached());
  await assert.rejects(getAwardsCached());
  assert.equal(listCalls, 5, 'a failed read is not remembered');
  failingSpy.mock.restore();

  assert.doesNotThrow(() => invalidateReferenceData(), 'invalidation is safe outside a Next.js request');
  mock.timers.reset();
  console.log('PASS test-reference-cache');
}

main().catch((error: unknown) => {
  console.error('FAIL test-reference-cache', error);
  process.exitCode = 1;
});
