import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { Query } from 'node-appwrite';
import {
  BatchStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  type AwardRow,
  type BingoCardRow,
  type BoothRow,
  type PdfBatchRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { downloadBatchPdfFromAppwrite } from '@/lib/appwrite/server';
import { generateA4BingoPdfBuffer } from '@/lib/pdf/a4-sheet-renderer';
import { loadAllPrintableBoothLogos } from '@/lib/pdf/booth-logos';

interface RouteContext {
  params: Promise<{
    filename: string;
  }>;
}

/**
 * SEC-03: Authenticated PDF file delivery route.
 * Restricts access exclusively to PRODUCTION and ADMIN roles.
 * Guards against directory traversal via strict regex validation.
 * Serves the PDF from Appwrite Storage, else rebuilds it from the batch record with the same HMAC
 * signatures and booth logos. A rebuild is never written to disk.
 */
export async function GET(request: Request, context: RouteContext) {

  const session = await getCurrentUser();
  if (!session || (session.role !== 'PRODUCTION' && session.role !== 'ADMIN')) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED_FILE_ACCESS' },
      { status: 403 }
    );
  }

  const rawFilename = (await context.params).filename;
  const filename = rawFilename.endsWith('.pdf') ? rawFilename : `${rawFilename}.pdf`;

  // Strict regex guard against path traversal attacks (e.g. ../ or null bytes)
  const isSafeFilename = /^[a-zA-Z0-9_\-]+\.pdf$/.test(filename);
  if (!isSafeFilename) {
    return NextResponse.json(
      { success: false, error: 'INVALID_FILENAME' },
      { status: 400 }
    );
  }

  const storageDir = path.join(process.cwd(), 'storage', 'private-pdfs');
  const filePath = path.join(storageDir, filename);

  // Path resolution guard to ensure the resolved path remains inside storageDir
  const resolvedPath = path.resolve(filePath);
  if (!resolvedPath.startsWith(path.resolve(storageDir))) {
    return NextResponse.json(
      { success: false, error: 'INVALID_PATH' },
      { status: 400 }
    );
  }

  let fileBuffer: Buffer | null = null;

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const batchResult = await tablesDB.listRows<PdfBatchRow>({
    total: false,
    databaseId,
    tableId: CORE_TABLES.PDF_BATCHES,
    queries: [Query.equal('fileName', filename), Query.limit(1)],
  });

  const batchRecord = batchResult.rows[0] ?? null;
  if (!batchRecord) {
    return NextResponse.json({ success: false, error: 'FILE_NOT_FOUND' }, { status: 404 });
  }

  const cardsCountResult = await tablesDB.listRows<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('pdfBatchId', batchRecord.$id), Query.limit(1)],
  });

  if (
    batchRecord.status !== BatchStatus.COMPLETED ||
    cardsCountResult.total !== batchRecord.totalCards
  ) {
    return NextResponse.json({ success: false, error: 'BATCH_NOT_READY' }, { status: 409 });
  }

  // Storage holds the PDF rendered for this batch. A local file with the same name can be left over
  // from an earlier database, so it only counts for a development batch that was never uploaded.
  if (batchRecord.fileId) {
    fileBuffer = await downloadBatchPdfFromAppwrite(batchRecord.fileId);
  } else if (process.env.NODE_ENV === 'development' && fs.existsSync(resolvedPath)) {
    fileBuffer = fs.readFileSync(resolvedPath);
  }

  if (!fileBuffer && process.env.EVENT_HMAC_SECRET) {
    // Deterministic vector PDF regeneration from database batch parameters
    const [awards, booths] = await Promise.all([
      listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.orderAsc('slotNumber')]),
      listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')]),
    ]);

    const rendered = await generateA4BingoPdfBuffer({
      batchNumber: batchRecord.batchNumber,
      startCardNumber: 1,
      totalCards: batchRecord.totalCards,
      awardsList: awards
        .slice(0, 6)
        .map((a) => ({ slotNumber: a.slotNumber, title: a.title })),
      secretKey: process.env.EVENT_HMAC_SECRET,
      boothLogos: await loadAllPrintableBoothLogos(booths),
    });

    fileBuffer = rendered.buffer;
  }

  if (!fileBuffer) {
    return NextResponse.json(
      { success: false, error: 'FILE_NOT_FOUND' },
      { status: 404 }
    );
  }

  const { searchParams } = new URL(request.url);
  const isDownload = searchParams.get('download') === '1';

  return new NextResponse(new Uint8Array(fileBuffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': fileBuffer.byteLength.toString(),
      'Content-Disposition': isDownload ? `attachment; filename="${filename}"` : 'inline',
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy':
        "default-src 'self' blob: data: chrome-extension:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: chrome-extension:; style-src 'self' 'unsafe-inline' chrome-extension:; img-src 'self' blob: data: chrome-extension:; object-src 'self' blob: data: chrome-extension:; frame-src 'self' blob: data: chrome-extension:; frame-ancestors 'self';",
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
