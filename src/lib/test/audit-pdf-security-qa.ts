import 'dotenv/config';
import assert from 'node:assert/strict';
import { Query } from 'node-appwrite';
import type { PdfBatchRow } from '../db/tablesdb';

async function main() {

  process.env.EVENT_HMAC_SECRET = process.env.EVENT_HMAC_SECRET || 'audit-hmac-539bfe825ee34e0dae4b1400a6f48ec0';
  process.env.APPWRITE_ENDPOINT = process.env.APPWRITE_ENDPOINT || 'http://localhost:8080/v1';
  process.env.APPWRITE_API_KEY = process.env.APPWRITE_API_KEY || 'local_appwrite_server_key';
  Object.assign(process.env, { NODE_ENV: 'test' });
  const {
    CORE_TABLES,
    getCoreDatabaseId,
    getTablesDB,
  } = await import('../db/tablesdb');
  const { generateCardBatch } = await import('../pdf/local-generator');
  const { loadPrintableBoothLogos } = await import('../pdf/booth-logos');
  const { downloadBoothLogoFromAppwrite } = await import('../appwrite/server');
  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const realFetch = globalThis.fetch;
  let dbFetchCalls = 0;
  globalThis.fetch = async () => {
    dbFetchCalls++;
    throw new Error('Unexpected DB access');
  };
  for (const count of [0, -4, 1, 141, 144, 201, 204, 4.5, NaN, Infinity]) {
    await assert.rejects(generateCardBatch({ totalCards: count }), /INVALID_BATCH_SIZE/);
  }
  assert.equal(dbFetchCalls, 0);
  globalThis.fetch = realFetch;
  console.log('PASS invalid batch counts rejected before DB access');

  Object.assign(process.env, { NODE_ENV: 'development' });
  const batches = await Promise.all([generateCardBatch({ totalCards: 4 }), generateCardBatch({ totalCards: 4 })]);
  assert.notEqual(batches[0].batchNumber, batches[1].batchNumber);
  for (const batch of batches) {
    const stored = await tablesDB.getRow<PdfBatchRow>({
      databaseId,
      tableId: CORE_TABLES.PDF_BATCHES,
      rowId: batch.batchId,
    });
    const cardsList = await tablesDB.listRows({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [Query.equal('pdfBatchId', batch.batchId), Query.limit(1)],
    });
    assert.equal(stored.status, 'COMPLETED');
    assert.equal(cardsList.total, 4);
    assert(batch.fileSizeBytes > 1000);
  }
  console.log('PASS concurrent batches have distinct numbers and four committed cards each');
  Object.assign(process.env, { NODE_ENV: 'production' });
  const originalBucketId = process.env.APPWRITE_STORAGE_BUCKET_ID;
  process.env.APPWRITE_STORAGE_BUCKET_ID = 'invalid-bucket-id-for-qa';
  const latestList = await tablesDB.listRows<PdfBatchRow>({
    databaseId,
    tableId: CORE_TABLES.PDF_BATCHES,
    queries: [Query.orderDesc('batchNumber'), Query.limit(1)],
  });
  const latest = latestList.rows[0];
  await assert.rejects(generateCardBatch({ totalCards: 4 }), /PDF_STORAGE_FAILED/);
  if (originalBucketId !== undefined) {
    process.env.APPWRITE_STORAGE_BUCKET_ID = originalBucketId;
  } else {
    delete process.env.APPWRITE_STORAGE_BUCKET_ID;
  }
  const failedList = await tablesDB.listRows<PdfBatchRow>({
    databaseId,
    tableId: CORE_TABLES.PDF_BATCHES,
    queries: [Query.greaterThan('batchNumber', latest.batchNumber), Query.limit(1)],
  });
  const failed = failedList.rows[0];
  const failedCards = await tablesDB.listRows({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('pdfBatchId', failed.$id), Query.limit(1)],
  });
  assert.equal(failed.status, 'FAILED');
  assert.equal(failedCards.total, 0);
  console.log(`PASS storage failure creates FAILED batch with zero inventory: ${failed.fileName}`);

  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('Unexpected fetch'); };
  process.env.APPWRITE_ENDPOINT = 'https://managed.example.test/v1';
  process.env.APPWRITE_API_KEY = 'audit-mocked-key';
  const prefix = 'https://managed.example.test/v1/storage/buckets/booth-logos/files/logo/view';
  const forbidden = ['http://127.0.0.1/secrets', 'http://169.254.169.254/latest/meta-data', `${prefix}?project=other`, `${prefix}?project=itechtivity-2027&redirect=http://127.0.0.1`, 'https://managed.example.test/v1/storage/buckets/other/files/logo/view?project=itechtivity-2027', '/uploads/booths/../../secret.png', '/uploads/booths/%2e%2e/secret.png', `${prefix}/../private?project=itechtivity-2027`];
  assert.deepEqual(await loadPrintableBoothLogos(forbidden.map((logoUrl, index) => ({ code: `QA${index}`, logoUrl }))), {});
  assert.equal(calls, 0);
  console.log('PASS forbidden network, project, query, bucket and traversal URLs never fetch');
  let cancelled = false;
  globalThis.fetch = async (_input, init) => {
    calls++;
    assert.equal(init?.redirect, 'error');
    assert(init.signal instanceof AbortSignal);
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(3 * 1024 * 1024)); controller.enqueue(new Uint8Array(1)); },
      cancel() { cancelled = true; },
    }));
  };
  assert.equal(await downloadBoothLogoFromAppwrite('logo'), null);
  assert(cancelled);
  console.log('PASS managed streaming reader cancels payload exceeding three MiB; redirect:error and abort signal set');
  globalThis.fetch = realFetch;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
