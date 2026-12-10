import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ID, Query } from 'node-appwrite';
import {
  BatchStatus,
  CardStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
  MAX_BATCH_CARDS,
  runTablesDbTransaction,
  StubStatus,
  type AwardRow,
  type BingoCardRow,
  type BoothRow,
  type PdfBatchRow,
  type SequenceCounterRow,
  type TicketStubRow,
} from '@/lib/db/tablesdb';
import { generateA4BingoPdfBuffer } from './a4-sheet-renderer';
import { generateStubSignature } from '@/lib/crypto/stub-tokens';
import { uploadBatchPdfToAppwrite } from '@/lib/appwrite/server';
import { loadPrintableBoothLogos } from './booth-logos';

/** Appwrite TablesDB rejects createRows calls with more than 100 rows. */
const CREATE_ROWS_CHUNK = 100;

export interface GenerateBatchParams {
  totalCards: number;
  batchNumber?: number;
}

export interface GeneratedBatchResult {
  batchId: string;
  batchNumber: number;
  fileName: string;
  totalCards: number;
  totalSheets: number;
  fileSizeBytes: number;
  publicUrl: string;
  executionId?: string;
}

async function allocateNextBatchNumber(
  tablesDB: ReturnType<typeof getTablesDB>,
  databaseId: string
): Promise<number> {

  try {
    const updatedCounter = await tablesDB.incrementRowColumn<SequenceCounterRow>({
      databaseId,
      tableId: CORE_TABLES.SEQUENCE_COUNTERS,
      rowId: 'pdf_batch_number',
      column: 'value',
      value: 1,
    });
    return updatedCounter.value;
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }

    const existingBatches = await tablesDB.listRows<PdfBatchRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.PDF_BATCHES,
      queries: [Query.orderDesc('batchNumber'), Query.limit(1)],
    });
    const nextValue = (existingBatches.rows[0]?.batchNumber ?? 0) + 1;

    await tablesDB.createRow<SequenceCounterRow>({
      databaseId,
      tableId: CORE_TABLES.SEQUENCE_COUNTERS,
      rowId: 'pdf_batch_number',
      data: { value: nextValue },
    });

    return nextValue;
  }
}

/**
 * Reserves a batch number before rendering, then publishes its inventory atomically.
 */
export async function generateCardBatch(
  params: GenerateBatchParams
): Promise<GeneratedBatchResult> {

  const { totalCards } = params;
  if (!Number.isInteger(totalCards) || totalCards < 4 || totalCards > MAX_BATCH_CARDS || totalCards % 4 !== 0) {
    throw new Error(`INVALID_BATCH_SIZE: Use a multiple of four between 4 and ${MAX_BATCH_CARDS} cards.`);
  }

  if (
    params.batchNumber !== undefined &&
    (!Number.isSafeInteger(params.batchNumber) || params.batchNumber < 1 || params.batchNumber > 2147483647)
  ) {
    throw new Error('INVALID_BATCH_NUMBER: Use a positive safe integer.');
  }

  const secretKey = process.env.EVENT_HMAC_SECRET;
  if (!secretKey || secretKey.length < 32) {
    throw new Error('CRITICAL_SECURITY_ERROR: EVENT_HMAC_SECRET environment variable is missing or shorter than 32 characters.');
  }

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const batchNumber = params.batchNumber ?? (await allocateNextBatchNumber(tablesDB, databaseId));
  const fileName = `bingo-batch-${batchNumber.toString().padStart(3, '0')}-cards-1-${totalCards}.pdf`;

  const reservedBatch = await tablesDB.createRow<PdfBatchRow>({
    databaseId,
    tableId: CORE_TABLES.PDF_BATCHES,
    rowId: ID.unique(),
    data: {
      batchNumber,
      fileId: null,
      fileName,
      fileSize: null,
      totalCards,
      totalSheets: totalCards / 4,
      status: BatchStatus.GENERATING,
    },
  });

  try {
    const [awards, allBooths] = await Promise.all([
      listAllRows<AwardRow>(
        CORE_TABLES.AWARDS,
        [Query.orderAsc('slotNumber'), Query.limit(6)],
        databaseId
      ),
      listAllRows<BoothRow>(
        CORE_TABLES.BOOTHS,
        [Query.orderAsc('code')],
        databaseId
      ),
    ]);

    const awardsSlice = awards.slice(0, 6);
    const awardsList = awardsSlice.map((award) => ({
      slotNumber: award.slotNumber,
      title: award.title,
    }));

    const boothsWithLogos = allBooths
      .filter((booth): booth is BoothRow & { logoUrl: string } => Boolean(booth.logoUrl))
      .slice(0, 100)
      .map((booth) => ({
        code: booth.code,
        logoUrl: booth.logoUrl,
      }));

    const boothLogos = await loadPrintableBoothLogos(boothsWithLogos);

    const { buffer, totalSheets } = await generateA4BingoPdfBuffer({
      batchNumber,
      startCardNumber: 1,
      totalCards,
      awardsList,
      secretKey,
      boothLogos,
    });

    const fileSizeBytes = buffer.length;

    // SEC-03: Cache in private server directory outside public/ for local/hybrid access
    if (process.env.NODE_ENV === 'development') {
      const storageDir = path.join(process.cwd(), 'storage', 'private-pdfs');
      if (!fs.existsSync(storageDir)) {
        fs.mkdirSync(storageDir, { recursive: true });
      }
      const filePath = path.join(storageDir, fileName);
      fs.writeFileSync(filePath, buffer);
    }

    // Upload generated PDF to Appwrite Cloud Storage (bingo-cards-pdf bucket)
    let appwriteFileId: string | null = null;
    try {
      appwriteFileId = await uploadBatchPdfToAppwrite(buffer, fileName);
    } catch (uploadError) {
      const message = uploadError instanceof Error ? uploadError.message : 'Unknown storage upload error.';
      throw new Error(`PDF_STORAGE_FAILED: ${message}`);
    }
    if (!appwriteFileId && process.env.NODE_ENV !== 'development') {
      throw new Error('PDF_STORAGE_FAILED: Durable PDF upload did not complete.');
    }

    // Persist batch and card entities in Appwrite TablesDB with bulk inserts inside an OCC transaction
    await runTablesDbTransaction(async (tx) => {

      const cardsToInsert: Array<{
        $id: string;
        cardSerial: string;
        masterQrHash: string;
        pdfBatchId: string;
        status: CardStatus;
        transactionId: null;
        activatedAt: null;
      }> = [];

      const stubsToInsert: Array<{
        $id: string;
        bingoCardId: string;
        cardSerial: string;
        slotNumber: number;
        awardId: string;
        stubSerial: string;
        signatureHash: string;
        status: StubStatus;
      }> = [];

      for (let c = 1; c <= totalCards; c++) {
        const cardId = crypto.randomUUID();
        const cardSerial = `B27-B${batchNumber.toString().padStart(2, '0')}-${c.toString().padStart(4, '0')}`;
        const masterQrHash = `MASTER:${cardSerial}`;

        cardsToInsert.push({
          $id: cardId,
          cardSerial,
          masterQrHash,
          pdfBatchId: reservedBatch.$id,
          status: CardStatus.GENERATED,
          transactionId: null,
          activatedAt: null,
        });

        for (const award of awardsSlice) {
          const stubSerial = `${cardSerial}-S${award.slotNumber}`;
          const signatureHash = generateStubSignature(stubSerial, award.slotNumber, secretKey);

          stubsToInsert.push({
            $id: crypto.randomUUID(),
            bingoCardId: cardId,
            cardSerial,
            slotNumber: award.slotNumber,
            awardId: award.$id,
            stubSerial,
            signatureHash,
            status: StubStatus.INACTIVE,
          });
        }
      }

      // createRows accepts at most 100 rows per call, so a full batch (up to 840 stubs) is
      // staged in chunks. Every chunk joins the same transaction, so the batch stays atomic.
      for (let start = 0; start < cardsToInsert.length; start += CREATE_ROWS_CHUNK) {
        await tx.tablesDB.createRows<BingoCardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          rows: cardsToInsert.slice(start, start + CREATE_ROWS_CHUNK),
          transactionId: tx.transactionId,
        });
      }

      for (let start = 0; start < stubsToInsert.length; start += CREATE_ROWS_CHUNK) {
        await tx.tablesDB.createRows<TicketStubRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          rows: stubsToInsert.slice(start, start + CREATE_ROWS_CHUNK),
          transactionId: tx.transactionId,
        });
      }

      await tx.tablesDB.updateRow<PdfBatchRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.PDF_BATCHES,
        rowId: reservedBatch.$id,
        data: {
          fileSize: fileSizeBytes,
          fileId: appwriteFileId,
          totalSheets,
          status: BatchStatus.COMPLETED,
        },
        transactionId: tx.transactionId,
      });
    });

    return {
      batchId: reservedBatch.$id,
      batchNumber,
      fileName,
      totalCards,
      totalSheets,
      fileSizeBytes,
      publicUrl: `/api/production/files/${fileName}`,
    };
  } catch (error) {
    try {
      await tablesDB.updateRow<PdfBatchRow>({
        databaseId,
        tableId: CORE_TABLES.PDF_BATCHES,
        rowId: reservedBatch.$id,
        data: { status: BatchStatus.FAILED },
      });
    } catch {
      console.error('PDF batch failure status could not be persisted.');
    }
    throw error;
  }
}
