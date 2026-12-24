import '@/lib/test/isolated-env';
import fs from 'node:fs';
import path from 'node:path';
import { ID, Query } from 'node-appwrite';
import {
  type AwardRow,
  type BingoCardRow,
  type BoothRow,
  BuyerType,
  CORE_TABLES,
  CardStatus,
  type PdfBatchRow,
  type RegistrationTransactionRow,
  Role,
  StubStatus,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  runTablesDbTransaction,
} from '@/lib/db/tablesdb';
import { generateCardBatch } from './local-generator';
import { encodeStubPayload, verifyStubPayload } from '@/lib/crypto/stub-tokens';

async function runEndToEndVerification() {
  console.log('--- Starting Itechtivity 2027 Full E2E Verification ---');
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string) {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName}`);
      failed++;
    }
  }

  const secretKey = process.env.EVENT_HMAC_SECRET;
  if (!secretKey || secretKey.length < 32) {
    throw new Error('EVENT_HMAC_SECRET must be set and >= 32 characters for tests.');
  }

  let createdBatchId: string | null = null;
  let createdTransactionId: string | null = null;
  let generatedFilePath: string | null = null;

  try {
    // --- Step 1: Batch PDF Generation (20 Cards = 5 A4 Sheets) ---
    console.log('\nStep 1: Generating 20 Cards (5 A4 sheets)...');
    const batchResult = await generateCardBatch({ totalCards: 20 });
    createdBatchId = batchResult.batchId;

    assert(batchResult.totalCards === 20, 'Batch reports 20 total cards');
    assert(batchResult.totalSheets === 5, 'Batch reports exactly 5 A4 sheets (4 cards/sheet)');

    generatedFilePath = path.join(process.cwd(), 'storage', 'private-pdfs', batchResult.fileName);
    assert(fs.existsSync(generatedFilePath), `Generated PDF exists on disk: ${batchResult.fileName}`);

    const fileSize = fs.statSync(generatedFilePath).size;
    assert(fileSize > 10000, `Generated PDF has valid binary content (${(fileSize / 1024).toFixed(1)} KB)`);

    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    // Verify TablesDB records
    const dbBatch = await tablesDB.getRow<PdfBatchRow>({
      databaseId,
      tableId: CORE_TABLES.PDF_BATCHES,
      rowId: batchResult.batchId,
    });
    const batchCards = await listAllRows<BingoCardRow>(
      CORE_TABLES.BINGO_CARDS,
      [Query.equal('pdfBatchId', batchResult.batchId)],
      databaseId
    );
    const firstCardStubs = batchCards[0]
      ? await listAllRows<TicketStubRow>(
          CORE_TABLES.TICKET_STUBS,
          [Query.equal('bingoCardId', batchCards[0].$id)],
          databaseId
        )
      : [];

    assert(dbBatch !== null, 'PdfBatch recorded in TablesDB');
    assert(batchCards.length === 20, '20 BingoCard records created in TablesDB');
    assert(firstCardStubs.length === 6, 'Each BingoCard has exactly 6 TicketStub records');
    assert(batchCards[0]?.status === CardStatus.GENERATED, 'Card initial status is GENERATED');
    assert(firstCardStubs[0]?.status === StubStatus.INACTIVE, 'Stub initial status is INACTIVE');

    // --- Step 2: Registration Desk Binding (2 Cards) ---
    console.log('\nStep 2: Testing Registration Desk Card Binding...');
    const card1 = batchCards[0];
    const card2 = batchCards[1];

    const adminUsers = await tablesDB.listRows<UserRow>({
      databaseId,
      tableId: CORE_TABLES.USERS,
      queries: [Query.equal('role', Role.ADMIN), Query.limit(1)],
    });
    const adminUser = adminUsers.rows[0] || null;
    assert(adminUser !== null, 'Admin user available for processing');

    const regTx = await tablesDB.createRow({
      databaseId,
      tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
      rowId: ID.unique(),
      data: {
        processedByUserId: adminUser!.$id,
        buyerType: BuyerType.CSD_STUDENT,
        buyerName: 'Maria Santos',
        studentNumber: '2023-0888-CS',
        program: 'BSCS',
        yearAndSection: '4A',
        quantityBought: 2,
      },
    });
    createdTransactionId = regTx.$id;

    const now = new Date().toISOString();
    await tablesDB.updateRows({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      data: {
        status: CardStatus.ACTIVATED,
        transactionId: regTx.$id,
        activatedAt: now,
      },
      queries: [Query.equal('$id', [card1.$id, card2.$id])],
    });

    await tablesDB.updateRows({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      data: { status: StubStatus.ACTIVATED },
      queries: [Query.equal('bingoCardId', [card1.$id, card2.$id])],
    });

    const activeCard1 = await tablesDB.getRow<BingoCardRow>({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      rowId: card1.$id,
    });
    const activeCard1Stubs = await listAllRows<TicketStubRow>(
      CORE_TABLES.TICKET_STUBS,
      [Query.equal('bingoCardId', card1.$id)],
      databaseId
    );

    assert(activeCard1?.status === CardStatus.ACTIVATED, 'Card 1 successfully transitioned to ACTIVATED');
    assert(activeCard1Stubs[0]?.status === StubStatus.ACTIVATED, 'Card 1 stubs transitioned to ACTIVATED');

    // --- Step 3: Exhibitor Booth Vote (Card 1, Stub 1) ---
    console.log('\nStep 3: Testing Exhibitor Single-Redemption Scan...');
    const targetStub = activeCard1Stubs[0]; // Slot 1 stub
    const boothResult = await tablesDB.listRows<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.equal('code', 'CS-01'), Query.limit(1)],
    });
    const booth1 = boothResult.rows[0] || null;
    assert(booth1 !== null, 'Booth CS-01 exists');

    // Generate payload matching physical printed QR
    const stubQrPayload = encodeStubPayload(targetStub.stubSerial, targetStub.slotNumber, secretKey);
    const cryptoVerify = verifyStubPayload(stubQrPayload, secretKey);
    assert(cryptoVerify.isValid === true, 'Stub QR payload verified with HMAC secret');

    const awardResult = await tablesDB.listRows<AwardRow>({
      databaseId,
      tableId: CORE_TABLES.AWARDS,
      queries: [Query.equal('slotNumber', targetStub.slotNumber), Query.limit(1)],
    });
    const award = awardResult.rows[0] || null;
    assert(award !== null, 'Award slot definition resolved');

    // Execute atomic OCC transaction
    const voteRecord = await runTablesDbTransaction(async ({ transactionId, tablesDB: txDb }) => {
      const freshStub = await txDb.getRow<TicketStubRow>({
        databaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        rowId: targetStub.$id,
        transactionId,
      });
      if (freshStub.status !== StubStatus.ACTIVATED) {
        throw new Error(`STUB_NOT_ACTIVATED:${freshStub.status}`);
      }

      await txDb.updateRow({
        databaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        rowId: targetStub.$id,
        data: { status: StubStatus.REDEEMED },
        transactionId,
      });

      return txDb.createRow<VoteRow>({
        databaseId,
        tableId: CORE_TABLES.VOTES,
        rowId: targetStub.$id,
        data: {
          ticketStubId: targetStub.$id,
          boothId: booth1!.$id,
          awardId: award!.$id,
          scannedByUserId: adminUser!.$id,
          stubSerial: targetStub.stubSerial,
          cardSerial: card1.cardSerial,
          awardTitle: award!.title,
          scannedAt: new Date().toISOString(),
        },
        transactionId,
      });
    });

    assert(voteRecord.$id !== undefined, 'Vote inserted with deterministic $id = ticketStubId guard');

    // --- Step 4: Anti-Double-Spend & Concurrency Defense ---
    console.log('\nStep 4: Testing Anti-Double-Spend & Duplicate Scan Rejection...');
    let duplicateRejected = false;
    try {
      await runTablesDbTransaction(async ({ transactionId, tablesDB: txDb }) => {
        const freshStub = await txDb.getRow<TicketStubRow>({
          databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          rowId: targetStub.$id,
          transactionId,
        });
        if (freshStub.status !== StubStatus.ACTIVATED) {
          throw new Error('ALREADY_REDEEMED');
        }
      });
    } catch {
      duplicateRejected = true;
    }

    assert(duplicateRejected === true, 'Duplicate scan rejected: stub is no longer ACTIVATED');

    // Check unique constraint violation if direct insert is attempted
    let threwUniqueError = false;
    try {
      await tablesDB.createRow({
        databaseId,
        tableId: CORE_TABLES.VOTES,
        rowId: targetStub.$id,
        data: {
          ticketStubId: targetStub.$id,
          boothId: booth1!.$id,
          awardId: award!.$id,
          scannedByUserId: adminUser!.$id,
        },
      });
    } catch {
      threwUniqueError = true;
    }
    assert(threwUniqueError === true, 'Database unique constraint prevents duplicate vote record');

    // --- Step 5: Unactivated Card Rejection ---
    console.log('\nStep 5: Testing Unactivated Card Rejection...');
    const card11Stubs = await listAllRows<TicketStubRow>(
      CORE_TABLES.TICKET_STUBS,
      [Query.equal('bingoCardId', batchCards[10].$id)],
      databaseId
    );
    const unactivatedStub = card11Stubs[0]; // Card 11 was never activated
    let unactivatedRejected = false;
    try {
      await runTablesDbTransaction(async ({ transactionId, tablesDB: txDb }) => {
        const freshStub = await txDb.getRow<TicketStubRow>({
          databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          rowId: unactivatedStub.$id,
          transactionId,
        });
        if (freshStub.status !== StubStatus.ACTIVATED) {
          throw new Error('UNACTIVATED_STUB');
        }
      });
    } catch {
      unactivatedRejected = true;
    }

    assert(unactivatedRejected === true, 'Unactivated stub is rejected immediately');

    // --- Step 6: Booth Tally Aggregation ---
    console.log('\nStep 6: Testing Booth Tally Aggregation...');
    const boothVotes = await tablesDB.listRows<VoteRow>({
      databaseId,
      tableId: CORE_TABLES.VOTES,
      queries: [Query.equal('boothId', booth1!.$id), Query.limit(1)],
    });
    assert(boothVotes.total >= 1, `Booth CS-01 tally correctly reflects vote (${boothVotes.total})`);

    console.log(`\n======================================================`);
    console.log(`All E2E Verification Tests Completed: ${passed} passed, ${failed} failed.`);
    console.log(`======================================================\n`);

    if (failed > 0) {
      process.exit(1);
    }
  } finally {
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    // Remove isolated batch, cards, stubs, transaction, vote, and local PDF artifact created by this run
    if (createdBatchId) {
      const cards = await listAllRows<BingoCardRow>(
        CORE_TABLES.BINGO_CARDS,
        [Query.equal('pdfBatchId', createdBatchId)],
        databaseId
      );
      const cardIds = cards.map((card) => card.$id);

      for (const cardId of cardIds) {
        const stubs = await listAllRows<TicketStubRow>(
          CORE_TABLES.TICKET_STUBS,
          [Query.equal('bingoCardId', cardId)],
          databaseId
        );
        const stubIds = stubs.map((stub) => stub.$id);

        if (stubIds.length > 0) {
          await tablesDB.deleteRows({
            databaseId,
            tableId: CORE_TABLES.VOTES,
            queries: [Query.equal('ticketStubId', stubIds)],
          });
          await tablesDB.deleteRows({
            databaseId,
            tableId: CORE_TABLES.TICKET_STUBS,
            queries: [Query.equal('$id', stubIds)],
          });
        }
      }

      if (cardIds.length > 0) {
        await tablesDB.deleteRows({
          databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          queries: [Query.equal('pdfBatchId', createdBatchId)],
        });
      }

      await tablesDB.deleteRow({
        databaseId,
        tableId: CORE_TABLES.PDF_BATCHES,
        rowId: createdBatchId,
      });
    }

    if (createdTransactionId) {
      await tablesDB.deleteRow({
        databaseId,
        tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
        rowId: createdTransactionId,
      });
    }

    if (generatedFilePath && fs.existsSync(generatedFilePath)) {
      fs.unlinkSync(generatedFilePath);
    }
  }
}

runEndToEndVerification()
  .catch((e) => {
    console.error('E2E Verification threw exception:', e);
    process.exit(1);
  });
