import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  type BingoCardRow,
  type PdfBatchRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';

async function getBatchSerialRange(batchId: string): Promise<string | undefined> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const [firstResult, lastResult] = await Promise.all([
    tablesDB.listRows<BingoCardRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [
        Query.equal('pdfBatchId', batchId),
        Query.orderAsc('cardSerial'),
        Query.limit(1),
      ],
    }),
    tablesDB.listRows<BingoCardRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [
        Query.equal('pdfBatchId', batchId),
        Query.orderDesc('cardSerial'),
        Query.limit(1),
      ],
    }),
  ]);

  const firstSerial = firstResult.rows[0]?.cardSerial;
  const lastSerial = lastResult.rows[0]?.cardSerial;

  return firstSerial && lastSerial ? `${firstSerial} — ${lastSerial}` : undefined;
}

export async function GET() {

  const session = await getCurrentUser();
  if (!session || (session.role !== 'PRODUCTION' && session.role !== 'ADMIN')) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED' },
      { status: 403 }
    );
  }

  try {
    const batches = await listAllRows<PdfBatchRow>(CORE_TABLES.PDF_BATCHES, [
      Query.orderDesc('batchNumber'),
    ]);

    const serialRanges = await Promise.all(
      batches.map((batch) => getBatchSerialRange(batch.$id))
    );

    // SEC-03: Private storage directory outside public/
    const storageDir = path.join(process.cwd(), 'storage', 'private-pdfs');

    const files = batches.map((batch, index) => {
      const localPath = path.join(storageDir, batch.fileName);
      const exists = fs.existsSync(localPath);
      let calculatedSize = batch.fileSize ?? 0;

      if (exists && calculatedSize === 0) {
        calculatedSize = fs.statSync(localPath).size;
      }

      return {
        id: batch.$id,
        batchNumber: batch.batchNumber,
        fileName: batch.fileName,
        totalCards: batch.totalCards,
        totalSheets: batch.totalSheets,
        fileSizeBytes: calculatedSize,
        status: batch.status,
        serialRange: serialRanges[index],
        createdAt: batch.$createdAt,
        downloadUrl: `/api/production/files/${batch.fileName}?download=1`,
        previewUrl: `/api/production/files/${batch.fileName}`,
      };
    });

    return NextResponse.json({
      success: true,
      files,
    });
  } catch (error) {
    console.error('Failed to list production PDF files:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_LIST_FILES' },
      { status: 500 }
    );
  }
}
