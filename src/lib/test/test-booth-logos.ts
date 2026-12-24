import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { Storage } from 'node-appwrite';

Object.assign(process.env, {
  NEXTAUTH_SECRET: 'isolated-booth-logo-session-secret-value',
  EVENT_HMAC_SECRET: 'isolated-booth-logo-event-secret-value',
  APPWRITE_API_KEY: 'isolated-booth-logo-test-key',
  APPWRITE_ENDPOINT: 'https://booth-logo.invalid/v1',
});

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { POST: uploadLogo } = require('../../app/api/admin/booths/upload/route') as typeof import('../../app/api/admin/booths/upload/route');
const { POST: generateBatch } = require('../../app/api/production/generate/route') as typeof import('../../app/api/production/generate/route');

const ONE_PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JPEG_HEADER = Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]);
const WEBP_HEADER = Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const FORMAT_MESSAGE = 'Use a PNG or JPEG file. WEBP and SVG logos cannot be printed on the cards.';

const account = {
  $id: 'user-booth-logo',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'admin@example.test',
  fullName: 'Logo Admin',
  role: 'ADMIN' as const,
  boothId: null,
};

const svgDataLogo = `data:image/svg+xml;base64,${SVG.toString('base64')}`;
const booths = [
  { $id: 'booth-1', code: 'CS-01', logoUrl: `data:image/png;base64,${ONE_PIXEL_PNG.toString('base64')}` },
  { $id: 'booth-2', code: 'CS-02', logoUrl: null },
  { $id: 'booth-3', code: 'CS-03', logoUrl: 'https://example.com/logo.png' },
  { $id: 'booth-4', code: 'CS-04', logoUrl: svgDataLogo },
];

let storageFails = false;
let storedFiles = 0;

const tablesDB = getTablesDB();
mock.method(tablesDB, 'getRow', async () => account);
mock.method(tablesDB, 'listRows', async (params: { tableId: string }) => {

  if (params.tableId === CORE_TABLES.BOOTHS) return { total: booths.length, rows: booths };
  if (params.tableId === CORE_TABLES.AWARDS) return { total: 1, rows: [{ $id: 'award-1', slotNumber: 1, title: 'Best Capstone' }] };
  return { total: 0, rows: [] };
});
mock.method(tablesDB, 'createRow', async (params: { data: Record<string, unknown> }) => ({ $id: 'row', ...params.data }));
mock.method(tablesDB, 'createRows', async () => ({ total: 0, rows: [] }));
mock.method(tablesDB, 'updateRow', async () => ({}));
mock.method(tablesDB, 'incrementRowColumn', async () => ({ value: 7 }));
mock.method(tablesDB, 'createTransaction', async () => ({ $id: 'tx-logo' }));
mock.method(tablesDB, 'updateTransaction', async () => ({ $id: 'tx-logo' }));
mock.method(Storage.prototype, 'createFile', async () => {

  if (storageFails) throw new Error('File extension not allowed');
  storedFiles += 1;
  return { $id: `file-${storedFiles}` };
});
mock.method(headers, 'cookies', async () => ({
  get: (name: string) => name === 'itech2027_session'
    ? { value: signSession({ userId: account.$id, email: account.email, fullName: account.fullName, role: account.role, boothId: null, accountVersion: account.$updatedAt }) }
    : undefined,
}));

const originalCwd = process.cwd();
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itech-booth-logo-'));
const uploadDir = path.join(workDir, 'public', 'uploads', 'booths');

const savedFiles = (): string[] => fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : [];

interface UploadResult {
  status: number;
  body: { success?: boolean; error?: string; message?: string; url?: string; fileName?: string };
}

async function upload(bytes: Buffer, fileName: string, type: string): Promise<UploadResult> {

  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], fileName, { type }));
  const response = await uploadLogo(new Request('http://localhost/api/admin/booths/upload', { method: 'POST', body: form }));
  return { status: response.status, body: await response.json() as UploadResult['body'] };
}

async function testContentDecidesTheType(): Promise<void> {

  for (const [label, bytes, fileName, type] of [
    ['text renamed to .png', Buffer.from('just some text'), 'text-renamed.png', 'image/png'],
    ['SVG', SVG, 'orange.svg', 'image/svg+xml'],
    ['WEBP', WEBP_HEADER, 'purple.webp', 'image/webp'],
    ['WEBP declared as PNG', WEBP_HEADER, 'purple.png', 'image/png'],
  ] as const) {
    const refused = await upload(bytes, fileName, type);
    assert.equal(refused.status, 400, label);
    assert.equal(refused.body.error, 'INVALID_FILE_TYPE', label);
    assert.equal(refused.body.message, FORMAT_MESSAGE, label);
  }
  assert.equal(storedFiles, 0, 'a refused file is never stored');
  assert.deepEqual(savedFiles(), []);

  for (const [bytes, fileName, type, extension] of [
    [ONE_PIXEL_PNG, 'logo.png', 'image/png', '.png'],
    [JPEG_HEADER, 'logo.webp', 'image/webp', '.jpg'],
  ] as const) {
    const accepted = await upload(bytes, fileName, type);
    assert.equal(accepted.status, 200, `${fileName}: ${accepted.body.error}`);
    assert.match(accepted.body.url ?? '', /\/storage\/buckets\/booth-logos\/files\/file-\d\/preview\?/);
    assert.ok(accepted.body.fileName?.endsWith(extension), `the stored name follows the content: ${accepted.body.fileName}`);
  }
  console.log('PASS logo upload: only real PNG and JPEG content is accepted.');
}

async function testStorageFailureIsAnError(): Promise<void> {

  storageFails = true;
  for (const mode of ['development', 'production']) {
    Object.assign(process.env, { NODE_ENV: mode });
    const failed = await upload(ONE_PIXEL_PNG, 'logo.png', 'image/png');
    assert.equal(failed.status, 502, mode);
    assert.equal(failed.body.success, false, mode);
    assert.equal(failed.body.url, undefined, mode);
  }
  assert.deepEqual(savedFiles(), [], 'a storage failure writes no local copy');
  storageFails = false;

  // Without storage, only a non-production server may keep the file on its own disk
  process.env.APPWRITE_API_KEY = 'local_appwrite_server_key';
  Object.assign(process.env, { NODE_ENV: 'production' });
  const refused = await upload(ONE_PIXEL_PNG, 'logo.png', 'image/png');
  assert.equal(refused.status, 502);
  assert.deepEqual(savedFiles(), []);
  Object.assign(process.env, { NODE_ENV: 'development' });
  const local = await upload(ONE_PIXEL_PNG, 'logo.png', 'image/png');
  assert.equal(local.status, 200);
  assert.equal(local.body.url, `/uploads/booths/${savedFiles()[0]}`);
  process.env.APPWRITE_API_KEY = 'isolated-booth-logo-test-key';
  console.log('PASS logo upload: a storage failure is reported, the disk fallback stays out of production.');
}

async function testBodyIsBounded(): Promise<void> {

  const oversized = { 'content-type': 'multipart/form-data; boundary=x' };
  const declared = await uploadLogo(new Request('http://localhost/api/admin/booths/upload', {
    method: 'POST', body: 'x', headers: { ...oversized, 'content-length': String(64 * 1024 * 1024) },
  }));
  assert.equal(declared.status, 413);

  let pulled = 0;
  const chunk = new Uint8Array(1024 * 1024);
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {

      pulled += 1;
      if (pulled > 64) controller.close();
      else controller.enqueue(chunk);
    },
  });
  const streamed = await uploadLogo(new Request('http://localhost/api/admin/booths/upload', {
    method: 'POST', body: endless, headers: oversized, duplex: 'half',
  } as RequestInit));
  assert.equal(streamed.status, 413);
  assert.ok(pulled < 8, `reading stops at the limit, pulled ${pulled} MiB`);

  const justOver = await upload(Buffer.concat([ONE_PIXEL_PNG, Buffer.alloc(3 * 1024 * 1024)]), 'big.png', 'image/png');
  assert.equal(justOver.status, 400);
  assert.equal(justOver.body.error, 'FILE_TOO_LARGE');
  console.log('PASS logo upload: the body is bounded before it is read.');
}

async function testBatchNamesUnprintedLogos(): Promise<void> {

  Object.assign(process.env, { NODE_ENV: 'production' });
  const response = await generateBatch(new Request('http://localhost/api/production/generate', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ totalCards: 4 }),
  }));
  const body = await response.json() as { success: boolean; batch: { unprintedLogoCodes: string[] } };
  assert.equal(response.status, 200, 'the batch still succeeds');
  assert.deepEqual(body.batch.unprintedLogoCodes, ['CS-03', 'CS-04']);
  assert.ok(!JSON.stringify(body).includes('example.com'), 'the answer names booth codes only');
  console.log('PASS batch generation names the booths whose logo could not be printed.');
}

async function main(): Promise<void> {

  process.chdir(workDir);
  await testContentDecidesTheType();
  await testStorageFailureIsAnError();
  await testBodyIsBounded();
  await testBatchNamesUnprintedLogos();
}

main().then(() => {
  process.chdir(originalCwd);
  fs.rmSync(workDir, { recursive: true, force: true });
  process.exit(0);
}).catch((error: unknown) => {
  process.chdir(originalCwd);
  fs.rmSync(workDir, { recursive: true, force: true });
  console.error('FAIL test-booth-logos', error);
  process.exit(1);
});
