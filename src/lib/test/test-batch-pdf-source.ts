import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { Storage } from 'node-appwrite';
import PDFDocument from 'pdfkit';

Object.assign(process.env, {
  NEXTAUTH_SECRET: 'isolated-batch-pdf-session-secret-value',
  EVENT_HMAC_SECRET: 'isolated-batch-pdf-event-secret-value',
  APPWRITE_API_KEY: 'isolated-batch-pdf-test-key',
  APPWRITE_ENDPOINT: 'https://batch-pdf.invalid/v1',
});

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { generateCalibrationPdfBuffer } = require('../pdf/calibration-sheet') as typeof import('../pdf/calibration-sheet');
const { getCardQuadrantBounds, getCardInternalLayout } = require('../pdf/a4-geometry') as typeof import('../pdf/a4-geometry');
const { GET: getFile } = require('../../app/api/production/files/[filename]/route') as typeof import('../../app/api/production/files/[filename]/route');
const { GET: listFiles } = require('../../app/api/production/files/route') as typeof import('../../app/api/production/files/route');

const FILE_NAME = 'bingo-batch-021-cards-1-4.pdf';
const STORED = Buffer.from('%PDF-stored-copy');
const STALE = Buffer.from('%PDF-stale-local-copy');
const ONE_PIXEL_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const account = {
  $id: 'user-batch-pdf',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'production@example.test',
  fullName: 'Production Tester',
  role: 'PRODUCTION' as const,
  boothId: null,
};

let fileId: string | null = null;
let storageFails = false;

function listFor(tableId: string, queries: string[]): { total: number; rows: unknown[] } {

  if (tableId === CORE_TABLES.PDF_BATCHES) {
    return {
      total: 1,
      rows: [{ $id: 'batch-21', $createdAt: '2026-12-10T00:00:00.000Z', batchNumber: 21, fileName: FILE_NAME, fileId, fileSize: STORED.length, totalCards: 4, totalSheets: 1, status: 'COMPLETED' }],
    };
  }
  if (tableId === CORE_TABLES.BINGO_CARDS) {
    const last = queries.some((query) => query.includes('orderDesc'));
    return { total: 4, rows: [{ $id: 'card', cardSerial: last ? 'B27-B21-0004' : 'B27-B21-0001' }] };
  }
  if (tableId === CORE_TABLES.AWARDS) {
    return { total: 1, rows: [{ $id: 'award-1', slotNumber: 1, title: "People's Choice" }] };
  }
  if (tableId === CORE_TABLES.BOOTHS) {
    return { total: 1, rows: [{ $id: 'booth-1', code: 'CS-01', logoUrl: ONE_PIXEL_PNG }] };
  }
  return { total: 0, rows: [] };
}

const tablesDB = getTablesDB();
const spies = [
  mock.method(tablesDB, 'getRow', async () => account),
  mock.method(tablesDB, 'listRows', async (params: { tableId: string; queries?: string[] }) => listFor(params.tableId, params.queries ?? [])),
  mock.method(Storage.prototype, 'getFileView', async () => {

    if (storageFails) throw new Error('storage unavailable');
    return STORED.buffer.slice(STORED.byteOffset, STORED.byteOffset + STORED.byteLength);
  }),
  mock.method(headers, 'cookies', async () => ({
    get: (name: string) => name === 'itech2027_session'
      ? { value: signSession({ userId: account.$id, email: account.email, fullName: account.fullName, role: account.role, boothId: null, accountVersion: account.$updatedAt }) }
      : undefined,
  })),
];

const originalCwd = process.cwd();
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itech-batch-pdf-'));
const localPath = path.join(workDir, 'storage', 'private-pdfs', FILE_NAME);

function setEnvironment(mode: 'development' | 'production'): void {

  Object.assign(process.env, { NODE_ENV: mode });
}

async function download(): Promise<Buffer> {

  const response = await getFile(new Request(`http://localhost/api/production/files/${FILE_NAME}`), { params: Promise.resolve({ filename: FILE_NAME }) });
  assert.equal(response.status, 200);
  return Buffer.from(await response.arrayBuffer());
}

function assertRebuilt(served: Buffer, label: string): void {

  assert.equal(served.subarray(0, 5).toString(), '%PDF-', label);
  assert.ok(served.length > 1000, `${label}: expected a rendered PDF, got "${served.toString('latin1').slice(0, 40)}"`);
}

async function main(): Promise<void> {

  process.chdir(workDir);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, STALE);

  for (const mode of ['development', 'production'] as const) {
    setEnvironment(mode);
    fileId = 'file-21';
    assert.equal((await download()).toString(), STORED.toString(), `${mode}: stored PDF wins over a local file with the same name`);
  }
  console.log('PASS stored PDF is served instead of a same-named local file.');

  setEnvironment('development');
  fileId = null;
  assert.equal((await download()).toString(), STALE.toString());
  console.log('PASS development batch without a fileId uses the local file.');

  storageFails = true;
  fileId = 'file-21';
  assertRebuilt(await download(), 'storage failure with a fileId rebuilds');
  storageFails = false;
  console.log('PASS a batch with a fileId never falls back to a local file.');

  setEnvironment('production');
  fileId = null;
  const image = mock.method(PDFDocument.prototype, 'image');
  assertRebuilt(await download(), 'production ignores local files');
  assert.equal(image.mock.callCount(), 4, 'rebuilt PDF draws the booth logo on each of the 4 cards');
  image.mock.restore();
  console.log('PASS rebuilt PDF includes booth logos.');

  assert.equal(fs.readFileSync(localPath).toString(), STALE.toString(), 'rebuild leaves storage files alone');
  fs.renameSync(localPath, `${localPath}.kept`);
  await download();
  assert.equal(fs.existsSync(localPath), false, 'rebuild writes nothing to storage');
  console.log('PASS rebuild writes no cache file.');

  const listed = await (await listFiles()).json() as { files: Array<{ firstSerial?: string; lastSerial?: string; serialRange?: string }> };
  assert.equal(listed.files[0].firstSerial, 'B27-B21-0001');
  assert.equal(listed.files[0].lastSerial, 'B27-B21-0004');
  assert.equal(listed.files[0].serialRange, 'B27-B21-0001 to B27-B21-0004');
  console.log('PASS batch list returns first and last serial.');

  const text = mock.method(PDFDocument.prototype, 'text');
  await generateCalibrationPdfBuffer();
  const calls: Array<{ arguments: unknown[] }> = text.mock.calls;
  const notes = calls.filter((call) => String(call.arguments[0]).startsWith('Check tear line'));
  text.mock.restore();
  assert.equal(notes.length, 4);
  notes.forEach((call, quadrant) => {
    const layout = getCardInternalLayout(getCardQuadrantBounds(quadrant).y);
    const noteBottom = Number(call.arguments[2]) + 6; // one 5pt Helvetica line
    assert.ok(noteBottom <= layout.perforationY, `card ${quadrant + 1}: note ends at ${noteBottom.toFixed(1)}, stub boxes start at ${layout.perforationY.toFixed(1)}`);
  });
  console.log('PASS calibration note is clear of the stub boxes.');
}

main().catch((error: unknown) => {
  console.error('FAIL test-batch-pdf-source', error);
  process.exitCode = 1;
}).finally(() => {
  process.chdir(originalCwd);
  fs.rmSync(workDir, { recursive: true, force: true });
  for (const spy of spies) spy.mock.restore();
});
