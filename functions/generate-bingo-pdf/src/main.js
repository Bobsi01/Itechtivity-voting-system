import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { ID, Query } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import { createAppwritePdfConfig } from './database-config.js';

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const MARGIN_MM = 5.0;
const MARGIN_PT = (MARGIN_MM * 72) / 25.4;
const PRINTABLE_WIDTH_PT = A4_WIDTH_PT - 2 * MARGIN_PT;
const PRINTABLE_HEIGHT_PT = A4_HEIGHT_PT - 2 * MARGIN_PT;
const CARDS_PER_ROW = 2;
const CARDS_PER_COL = 2;
const CARDS_PER_SHEET = 4;
const CARD_WIDTH_PT = PRINTABLE_WIDTH_PT / CARDS_PER_ROW;
const CARD_HEIGHT_PT = PRINTABLE_HEIGHT_PT / CARDS_PER_COL;
const CUT_VERTICAL_X = A4_WIDTH_PT / 2;
const CUT_HORIZONTAL_Y = A4_HEIGHT_PT / 2;

// Cap at 140 cards so 140 cards + 840 stubs + 1 batch update = 981 rows (< 1,000 Appwrite Pro tx limit)
const MAX_BATCH_CARDS = 140;
const MAX_TX_RETRIES = 3;

const CORE_TABLES = {
  AWARDS: 'awards',
  BINGO_CARDS: 'bingo_cards',
  TICKET_STUBS: 'ticket_stubs',
  PDF_BATCHES: 'pdf_batches',
  SEQUENCE_COUNTERS: 'sequence_counters',
};

function getBoothCode(row, column) {

  // Center 2x2 Master QR Block occupies columns 3 & 4 and rows 2 & 3
  if ((column === 3 || column === 4) && (row === 2 || row === 3)) {
    return null;
  }

  const cell = row * 8 + column;
  let skipped = 0;
  if (cell > 18) skipped += 2;
  if (cell > 26) skipped += 2;

  return `CS-${String(cell + 1 - skipped).padStart(2, '0')}`;
}

function generateStubSignature(stubSerial, slotNumber, secretKey) {

  const hmac = crypto.createHmac('sha256', secretKey);
  hmac.update(`${stubSerial}:${slotNumber}`);
  return hmac.digest('base64url').slice(0, 24);
}

function generateStubVerificationCode(stubSerial, slotNumber, secretKey) {

  const hmac = crypto.createHmac('sha256', secretKey);
  hmac.update(`${stubSerial}:${slotNumber}:PIN`);
  return hmac.digest('hex').slice(0, 8).toUpperCase();
}

function encodeStubPayload(stubSerial, slotNumber, secretKey) {

  const signature = generateStubSignature(stubSerial, slotNumber, secretKey);
  const rawString = `${stubSerial}|${slotNumber}|${signature}`;
  return Buffer.from(rawString, 'utf8').toString('base64url');
}

function renderVectorQr(doc, text, x, y, size) {

  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const modules = qr.modules;
  const cellSize = size / modules.size;

  doc.save();
  doc.fillColor('#000000');

  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col)) {
        doc.rect(x + col * cellSize, y + row * cellSize, cellSize, cellSize).fill();
      }
    }
  }

  doc.restore();
}

function drawSheetGuidelines(doc) {

  doc.save();
  doc.strokeColor('#999999').lineWidth(0.5).dash(4, { space: 4 });
  doc.moveTo(CUT_VERTICAL_X, 0).lineTo(CUT_VERTICAL_X, A4_HEIGHT_PT).stroke();
  doc.moveTo(0, CUT_HORIZONTAL_Y).lineTo(A4_WIDTH_PT, CUT_HORIZONTAL_Y).stroke();

  const margin = MARGIN_PT;
  const tick = 10;
  doc.undash().strokeColor('#bbbbbb').lineWidth(0.4);
  doc.moveTo(margin - tick, margin).lineTo(margin, margin).lineTo(margin, margin - tick).stroke();
  doc.moveTo(A4_WIDTH_PT - margin + tick, margin).lineTo(A4_WIDTH_PT - margin, margin).lineTo(A4_WIDTH_PT - margin, margin - tick).stroke();
  doc.moveTo(margin - tick, A4_HEIGHT_PT - margin).lineTo(margin, A4_HEIGHT_PT - margin).lineTo(margin, A4_HEIGHT_PT - margin + tick).stroke();
  doc.moveTo(A4_WIDTH_PT - margin + tick, A4_HEIGHT_PT - margin).lineTo(A4_WIDTH_PT - margin, A4_HEIGHT_PT - margin).lineTo(A4_WIDTH_PT - margin, A4_HEIGHT_PT - margin + tick).stroke();
  doc.restore();
}

function renderSingleCardQuadrant(doc, bounds, card) {

  const { x, y, width } = bounds;
  const headerHeight = 42;
  const gridHeight = 240;
  const demographicHeight = 18;
  const perforationY = y + headerHeight + gridHeight + demographicHeight;
  const stubHeight = CARD_HEIGHT_PT - (headerHeight + gridHeight + demographicHeight);
  const stubWidth = CARD_WIDTH_PT / 6;

  doc.save();

  // Outer card frame and header title
  doc.strokeColor('#000000').lineWidth(0.75).undash();
  doc.rect(x + 1, y + 1, width - 2, CARD_HEIGHT_PT - 2).stroke();

  doc.strokeColor('#666666').lineWidth(0.5);
  doc.moveTo(x + 4, y + 5).lineTo(x + width - 4, y + 5).stroke();
  doc.moveTo(x + 4, y + 8).lineTo(x + 40, y + 8).stroke();
  doc.moveTo(x + width - 40, y + 8).lineTo(x + width - 4, y + 8).stroke();

  doc.font('Helvetica-Bold').fontSize(11).fillColor('#000000');
  doc.text('ITECHTIVITY 2027', x + 4, y + 12, { width: width - 8, align: 'center' });

  doc.font('Helvetica').fontSize(6).fillColor('#333333');
  doc.text('UNIVERSITY OF CALOOCAN CITY - CSD CAPSTONE', x + 4, y + 25, { width: width - 8, align: 'center' });

  doc.font('Courier-Bold').fontSize(6.5).fillColor('#000000');
  doc.text(`CARD SERIAL: #${card.cardSerial}`, x + 4, y + 34, { width: width - 8, align: 'center' });

  // 8x7 Booth Grid with central Master QR block (52 booths + 4-cell Master QR)
  const gridX = x + 3;
  const gridY = y + headerHeight;
  const gridW = width - 6;
  const cols = 8;
  const rows = 7;
  const cellW = gridW / cols;
  const cellH = gridHeight / rows;

  for (let rowIndex = 0; rowIndex < rows; rowIndex++) {
    for (let colIndex = 0; colIndex < cols; colIndex++) {
      const cellX = gridX + colIndex * cellW;
      const cellY = gridY + rowIndex * cellH;
      const isCenterBlock = (colIndex === 3 || colIndex === 4) && (rowIndex === 2 || rowIndex === 3);

      if (isCenterBlock) {
        if (rowIndex === 2 && colIndex === 3) {
          const masterW = cellW * 2;
          const masterH = cellH * 2;
          doc.strokeColor('#000000').lineWidth(0.65);
          doc.rect(cellX + 0.5, cellY + 0.5, masterW - 1, masterH - 1).stroke();

          const csdY = cellY + 2.5;
          doc.font('Helvetica-Bold').fontSize(7.8).fillColor('#000000');
          doc.text('CSD', cellX + 1, csdY, { width: masterW - 2, align: 'center' });

          const qrSize = 44.5;
          const qrX = cellX + (masterW - qrSize) / 2;
          const qrY = csdY + 10.5;
          renderVectorQr(doc, `MASTER:${card.cardSerial}`, qrX, qrY, qrSize);

          const serialY = qrY + qrSize + 2.5;
          doc.font('Courier-Bold').fontSize(4.8).fillColor('#000000');
          doc.text(`#${card.cardSerial}`, cellX + 1, serialY, {
            width: masterW - 2,
            align: 'center',
            lineBreak: false,
          });
        }
        continue;
      }

      doc.strokeColor('#888888').lineWidth(0.35);
      doc.rect(cellX + 0.5, cellY + 0.5, cellW - 1, cellH - 1).stroke();

      const boothCode = getBoothCode(rowIndex, colIndex);
      if (!boothCode) continue;

      doc.font('Helvetica-Bold').fontSize(5.5).fillColor('#000000');
      doc.text(boothCode, cellX + 1, cellY + 2.5, { width: cellW - 2, align: 'center' });

      doc.strokeColor('#bbbbbb').lineWidth(0.25);
      doc.rect(cellX + 3, cellY + 9.5, cellW - 6, cellH - 12.5).stroke();
      doc.font('Helvetica').fontSize(4.5).fillColor('#666666');
      doc.text('STAMP', cellX + 3, cellY + 15, { width: cellW - 6, align: 'center' });
    }
  }

  // Demographic fields and perforation divider
  const demoY = gridY + gridHeight + 3;
  doc.font('Helvetica').fontSize(6).fillColor('#000000');
  doc.text('Name: ______________________', x + 5, demoY);
  doc.text('Program/Yr/Sec: ________________', x + width / 2, demoY);

  doc.strokeColor('#000000').lineWidth(0.6).dash(3, { space: 2 });
  doc.moveTo(x + 1, perforationY).lineTo(x + width - 1, perforationY).stroke();

  // Render 6 detachable voting stubs with vector QR codes
  const stubY = perforationY + 1;
  const innerStubH = stubHeight - 2;

  for (let stubIndex = 0; stubIndex < card.stubs.length; stubIndex++) {
    const stub = card.stubs[stubIndex];
    const stubX = x + stubIndex * stubWidth;

    if (stubIndex > 0) {
      doc.strokeColor('#555555').lineWidth(0.4).dash(2, { space: 2 });
      doc.moveTo(stubX, stubY).lineTo(stubX, stubY + innerStubH).stroke();
    }

    const qrSize = 32;
    const qrX = stubX + (stubWidth - qrSize) / 2;
    const qrY = stubY + 3;

    renderVectorQr(doc, stub.qrPayload, qrX, qrY, qrSize);

    doc.undash();
    doc.font('Courier-Bold').fontSize(4.2).fillColor('#000000');
    doc.text(`#${stub.stubSerial}`, stubX + 1, qrY + qrSize + 1.5, { width: stubWidth - 2, align: 'center' });

    if (stub.verificationCode) {
      doc.font('Courier-Bold').fontSize(4).fillColor('#222222');
      doc.text(`PIN:${stub.verificationCode}`, stubX + 1, qrY + qrSize + 6.5, { width: stubWidth - 2, align: 'center' });
    }

    doc.font('Helvetica-Bold').fontSize(4.8).fillColor('#000000');
    doc.text(`SLOT ${stub.slotNumber}`, stubX + 1, qrY + qrSize + 12, { width: stubWidth - 2, align: 'center' });

    doc.font('Helvetica-Bold').fontSize(4.3).fillColor('#222222');
    doc.text(stub.awardTitle.toUpperCase(), stubX + 1, qrY + qrSize + 18.5, {
      width: stubWidth - 2,
      align: 'center',
      lineGap: 0.5,
    });

    doc.font('Helvetica-Bold').fontSize(7).fillColor('#bbbbbb');
    doc.text('VOTE', stubX + 1, stubY + innerStubH - 10, { width: stubWidth - 2, align: 'center' });
  }

  doc.restore();
}

async function allocateNextBatchNumber(tablesDB, coreDatabaseId) {

  try {
    const updatedCounter = await tablesDB.incrementRowColumn({
      databaseId: coreDatabaseId,
      tableId: CORE_TABLES.SEQUENCE_COUNTERS,
      rowId: 'pdf_batch_number',
      column: 'value',
      value: 1,
    });
    return updatedCounter.value;
  } catch (err) {
    if (err?.code !== 404) {
      throw err;
    }

    const existingBatches = await tablesDB.listRows({
      databaseId: coreDatabaseId,
      tableId: CORE_TABLES.PDF_BATCHES,
      queries: [Query.orderDesc('batchNumber'), Query.limit(1)],
    });
    const nextValue = (existingBatches.rows?.[0]?.batchNumber ?? 0) + 1;

    await tablesDB.createRow({
      databaseId: coreDatabaseId,
      tableId: CORE_TABLES.SEQUENCE_COUNTERS,
      rowId: 'pdf_batch_number',
      data: { value: nextValue },
    });

    return nextValue;
  }
}

async function runTablesDbTransaction(tablesDB, work) {

  let lastError = null;

  for (let attempt = 0; attempt <= MAX_TX_RETRIES; attempt += 1) {
    const transaction = await tablesDB.createTransaction({ ttl: 60 });

    try {
      const result = await work(transaction.$id);

      await tablesDB.updateTransaction({
        transactionId: transaction.$id,
        commit: true,
      });

      return result;
    } catch (err) {
      lastError = err;

      try {
        await tablesDB.updateTransaction({
          transactionId: transaction.$id,
          rollback: true,
        });
      } catch {
        // Best-effort rollback before retry or re-throw
      }

      const isConflict = err?.code === 409 && err?.type === 'transaction_conflict';
      if (isConflict && attempt < MAX_TX_RETRIES) {
        const backoffMs = 25 * (attempt + 1) + Math.floor(Math.random() * 25);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }

      throw err;
    }
  }

  throw lastError;
}

export default async ({ req, res, log, error }) => {

  let payload = {};
  try {
    if (typeof req.body === 'string' && req.body.trim().length > 0) {
      payload = JSON.parse(req.body);
    } else if (req.body && typeof req.body === 'object') {
      payload = req.body;
    }
  } catch (parseErr) {
    error(`Invalid JSON payload: ${parseErr.message}`);
    return res.json({ success: false, error: 'INVALID_JSON_PAYLOAD' }, 400);
  }

  const totalCards = Number(payload.totalCards ?? 20);
  if (!Number.isInteger(totalCards) || totalCards < 4 || totalCards > MAX_BATCH_CARDS || totalCards % 4 !== 0) {
    error(`Invalid totalCards (${totalCards}). Must be a multiple of 4 between 4 and ${MAX_BATCH_CARDS}.`);
    return res.json({ success: false, error: 'INVALID_BATCH_SIZE' }, 400);
  }

  const secretKey = process.env.EVENT_HMAC_SECRET;
  if (!secretKey || secretKey.length < 32) {
    error('Missing or weak EVENT_HMAC_SECRET');
    return res.json({ success: false, error: 'INVALID_HMAC_SECRET' }, 500);
  }

  if (!process.env.APPWRITE_API_KEY) {
    error('Missing APPWRITE_API_KEY.');
    return res.json({ success: false, error: 'MISSING_APPWRITE_API_KEY' }, 500);
  }

  const {
    tablesDB,
    storage,
    coreDatabaseId,
    realtimeDatabaseId,
    bucketId,
    batchesRealtimeTableId,
  } = createAppwritePdfConfig();

  let activeBatchId = typeof payload.batchId === 'string' && payload.batchId.trim().length > 0
    ? payload.batchId.trim()
    : null;

  try {
    const batchNumber = Number.isSafeInteger(Number(payload.batchNumber)) && Number(payload.batchNumber) >= 1
      ? Number(payload.batchNumber)
      : await allocateNextBatchNumber(tablesDB, coreDatabaseId);

    const totalSheets = Math.ceil(totalCards / CARDS_PER_SHEET);
    const fileName = payload.fileName || `bingo-batch-${batchNumber.toString().padStart(3, '0')}-cards-1-${totalCards}.pdf`;

    if (!activeBatchId) {
      const reservedBatch = await tablesDB.createRow({
        databaseId: coreDatabaseId,
        tableId: CORE_TABLES.PDF_BATCHES,
        rowId: ID.unique(),
        data: {
          batchNumber,
          fileId: null,
          fileName,
          fileSize: null,
          totalCards,
          totalSheets,
          status: 'GENERATING',
        },
      });
      activeBatchId = reservedBatch.$id;
    }

    const coreAwardsResponse = await tablesDB.listRows({
      databaseId: coreDatabaseId,
      tableId: CORE_TABLES.AWARDS,
      queries: [Query.orderAsc('slotNumber'), Query.limit(6)],
    });
    const coreAwards = Array.isArray(coreAwardsResponse.rows) ? coreAwardsResponse.rows : [];
    const awardBySlot = new Map(coreAwards.map((award) => [award.slotNumber, award]));

    const rawAwardsList = Array.isArray(payload.awardsList) && payload.awardsList.length > 0
      ? payload.awardsList.slice(0, 6)
      : coreAwards.map((award) => ({
          awardId: award.$id,
          slotNumber: award.slotNumber,
          title: award.title,
        }));

    const awardsList = rawAwardsList.map((award) => ({
      awardId: award.awardId || awardBySlot.get(award.slotNumber)?.$id || `slot-${award.slotNumber}`,
      slotNumber: Number(award.slotNumber),
      title: String(award.title),
    }));

    log(`Starting vector PDF generation for Batch #${batchNumber} (${totalCards} cards, ${totalSheets} sheets)...`);

    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      autoFirstPage: false,
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));

    let cardSequence = 1;
    const cardsToInsert = [];
    const stubsToInsert = [];

    for (let sheetIndex = 0; sheetIndex < totalSheets; sheetIndex++) {
      doc.addPage({ size: 'A4', margin: 0 });
      drawSheetGuidelines(doc);

      for (let quadIndex = 0; quadIndex < CARDS_PER_SHEET; quadIndex++) {
        if (cardSequence > totalCards) break;

        const colIndex = quadIndex % CARDS_PER_ROW;
        const rowIndex = Math.floor(quadIndex / CARDS_PER_ROW);
        const bounds = {
          x: MARGIN_PT + colIndex * CARD_WIDTH_PT,
          y: MARGIN_PT + rowIndex * CARD_HEIGHT_PT,
          width: CARD_WIDTH_PT,
          height: CARD_HEIGHT_PT,
        };

        const cardId = crypto.randomUUID();
        const cardSerial = `B27-B${batchNumber.toString().padStart(2, '0')}-${cardSequence.toString().padStart(4, '0')}`;

        cardsToInsert.push({
          $id: cardId,
          cardSerial,
          masterQrHash: `MASTER:${cardSerial}`,
          pdfBatchId: activeBatchId,
          status: 'GENERATED',
          transactionId: null,
          activatedAt: null,
        });

        const renderedStubs = awardsList.map((award) => {
          const stubSerial = `${cardSerial}-S${award.slotNumber}`;
          const signatureHash = generateStubSignature(stubSerial, award.slotNumber, secretKey);

          stubsToInsert.push({
            $id: crypto.randomUUID(),
            bingoCardId: cardId,
            cardSerial,
            slotNumber: award.slotNumber,
            awardId: award.awardId,
            stubSerial,
            signatureHash,
            status: 'INACTIVE',
          });

          return {
            slotNumber: award.slotNumber,
            stubSerial,
            awardTitle: award.title,
            qrPayload: encodeStubPayload(stubSerial, award.slotNumber, secretKey),
            verificationCode: generateStubVerificationCode(stubSerial, award.slotNumber, secretKey),
          };
        });

        renderSingleCardQuadrant(doc, bounds, { cardSerial, stubs: renderedStubs });
        cardSequence++;
      }
    }

    doc.end();

    const pdfBuffer = await new Promise((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const inputFile = InputFile.fromBuffer(pdfBuffer, fileName);
    const uploaded = await storage.createFile({
      bucketId,
      fileId: ID.unique(),
      file: inputFile,
    });
    const uploadedFileId = uploaded.$id;
    log(`Uploaded PDF to Appwrite Storage bucket ${bucketId}: ${uploadedFileId} (${pdfBuffer.length} bytes)`);

    // Commit cards, stubs, and batch completion atomically in itech2027-core
    await runTablesDbTransaction(tablesDB, async (transactionId) => {

      await tablesDB.createRows({
        databaseId: coreDatabaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        rows: cardsToInsert,
        transactionId,
      });

      await tablesDB.createRows({
        databaseId: coreDatabaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        rows: stubsToInsert,
        transactionId,
      });

      await tablesDB.updateRow({
        databaseId: coreDatabaseId,
        tableId: CORE_TABLES.PDF_BATCHES,
        rowId: activeBatchId,
        data: {
          status: 'COMPLETED',
          fileId: uploadedFileId,
          fileSize: pdfBuffer.length,
          totalSheets,
        },
        transactionId,
      });
    });

    log(`Committed Batch ${activeBatchId} (${cardsToInsert.length} cards, ${stubsToInsert.length} stubs) in itech2027-core.`);

    // Broadcast batch completion event over Appwrite Realtime WebSockets (non-fatal if broadcast fails)
    try {
      await tablesDB.createRow({
        databaseId: realtimeDatabaseId,
        tableId: batchesRealtimeTableId,
        rowId: ID.unique(),
        data: {
          batchId: activeBatchId,
          batchNumber,
          status: 'COMPLETED',
          fileId: uploadedFileId,
          fileName,
          totalCards,
          totalSheets,
          fileSize: pdfBuffer.length,
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (broadcastErr) {
      error(`Realtime batch broadcast warning: ${broadcastErr?.message || 'unknown'}`);
    }

    return res.json({
      success: true,
      batchId: activeBatchId,
      batchNumber,
      fileId: uploadedFileId,
      fileName,
      totalCards,
      totalSheets,
      fileSize: pdfBuffer.length,
    });
  } catch (err) {
    error('Async PDF generation failed.');

    if (activeBatchId) {
      try {
        await tablesDB.updateRow({
          databaseId: coreDatabaseId,
          tableId: CORE_TABLES.PDF_BATCHES,
          rowId: activeBatchId,
          data: { status: 'FAILED' },
        });
      } catch {
        error('Failed to persist PDF batch failure status.');
      }
    }

    return res.json({ success: false, error: 'PDF_GENERATION_FAILED' }, 500);
  }
};
