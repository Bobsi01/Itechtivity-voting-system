import '@/lib/test/isolated-env';
import assert from 'node:assert';
import { ID, Query } from 'node-appwrite';
import {
  type AwardRow,
  BatchStatus,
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
} from '../../lib/db/tablesdb';
import { POST as postBatchCards } from '../../app/api/admin/cards/batch/route';

async function runCardsAdminVerification() {

  console.log('--- Starting Cards Admin Batch Deprecation & Inspection Verification ---');

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  // 1. Find or verify an admin user
  const adminUsers = await tablesDB.listRows<UserRow>({
    databaseId,
    tableId: CORE_TABLES.USERS,
    queries: [Query.equal('role', Role.ADMIN), Query.limit(1)],
  });
  const adminUser = adminUsers.rows[0] || null;
  assert(adminUser, 'Admin user must exist in database');
  console.log('[PASS] Admin user identified:', adminUser.email);

  // 2. Find a generated card batch or create a temporary one for testing
  const generatedCardsList = await tablesDB.listRows<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('status', CardStatus.GENERATED), Query.limit(3)],
  });
  let targetCards = generatedCardsList.rows;

  if (targetCards.length === 0) {
    console.log('No unactivated cards found in existing batches, creating test batch...');
    const awardsList = await tablesDB.listRows<AwardRow>({
      databaseId,
      tableId: CORE_TABLES.AWARDS,
      queries: [Query.limit(6)],
    });
    const newBatch = await tablesDB.createRow({
      databaseId,
      tableId: CORE_TABLES.PDF_BATCHES,
      rowId: ID.unique(),
      data: {
        batchNumber: 999,
        fileName: 'test-batch-999.pdf',
        totalCards: 3,
        totalSheets: 1,
        status: BatchStatus.COMPLETED,
      },
    });

    targetCards = [];
    for (let i = 1; i <= 3; i++) {
      const cardSerial = `B27-B99-000${i}`;
      const card = await tablesDB.createRow<BingoCardRow>({
        databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        rowId: ID.unique(),
        data: {
          cardSerial,
          masterQrHash: `MASTER:${cardSerial}`,
          transactionId: null,
          pdfBatchId: newBatch.$id,
          activatedAt: null,
          status: CardStatus.GENERATED,
        },
      });
      targetCards.push(card);

      for (const award of awardsList.rows) {
        await tablesDB.createRow({
          databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          rowId: ID.unique(),
          data: {
            bingoCardId: card.$id,
            cardSerial,
            slotNumber: award.slotNumber,
            awardId: award.$id,
            stubSerial: `${cardSerial}-S${award.slotNumber}`,
            signatureHash: 'test-signature-hash',
            status: StubStatus.INACTIVE,
          },
        });
      }
    }
  }

  assert(targetCards.length > 0, 'Batch with unactivated cards must be available');
  targetCards = targetCards.slice(0, 2);
  const targetSerials = targetCards.map((c) => c.cardSerial);
  console.log(`[PASS] Selected ${targetSerials.length} unactivated cards for batch activation:`, targetSerials);

  // 3a. Assert that batch activation endpoint returns HTTP 404 Not Found (permanently deprecated)
  const batchRes = await postBatchCards();
  assert.strictEqual(batchRes.status, 404, 'Batch activation endpoint must return HTTP 404 Not Found');
  const batchBody = (await batchRes.json()) as { success: boolean; error: string; message: string };
  assert.strictEqual(batchBody.success, false, 'Batch activation response success must be false');
  assert.strictEqual(batchBody.error, 'NOT_FOUND', 'Batch activation response error must be NOT_FOUND');
  console.log('[PASS] Batch activation deprecation verified: POST /api/admin/cards/batch returns 404 Not Found.');

  // 3b. Perform POS registration binding transaction to activate target cards exclusively via point-of-sale
  const transaction = await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
    rowId: ID.unique(),
    data: {
      processedByUserId: adminUser.$id,
      buyerType: BuyerType.CSD_STUDENT,
      buyerName: 'Senior Capstone Bulk Delegation',
      studentNumber: '2023-CS-9999',
      program: 'BSCS',
      yearAndSection: '4A',
      affiliation: 'College of Computer Studies',
      contactInfo: 'delegation@ucc.edu.ph',
      quantityBought: targetCards.length,
    },
  });

  const cardIds = targetCards.map((c) => c.$id);
  const now = new Date().toISOString();

  await tablesDB.updateRows({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    data: {
      status: CardStatus.ACTIVATED,
      transactionId: transaction.$id,
      activatedAt: now,
    },
    queries: [Query.equal('$id', cardIds), Query.equal('status', CardStatus.GENERATED)],
  });

  await tablesDB.updateRows({
    databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    data: { status: StubStatus.ACTIVATED },
    queries: [Query.equal('bingoCardId', cardIds), Query.equal('status', StubStatus.INACTIVE)],
  });

  console.log('[PASS] Exclusive POS registration activation committed successfully.');

  // 4. Test Card Inspection on the first activated card mimicking GET /api/admin/cards?serial=...
  const inspectedSerial = targetSerials[0];
  const inspectedList = await tablesDB.listRows<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('cardSerial', inspectedSerial), Query.limit(1)],
  });
  const inspected = inspectedList.rows[0] || null;
  assert(inspected, 'Inspected card must exist');
  assert(inspected.status === CardStatus.ACTIVATED, 'Card status must be ACTIVATED');
  console.log('[PASS] Card status verified:', inspected.status);

  const inspectedTx = inspected.transactionId
    ? await tablesDB.getRow<RegistrationTransactionRow>({
        databaseId,
        tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
        rowId: inspected.transactionId,
      })
    : null;
  const processedByUser = inspectedTx
    ? await tablesDB.getRow<UserRow>({
        databaseId,
        tableId: CORE_TABLES.USERS,
        rowId: inspectedTx.processedByUserId,
      })
    : null;
  const inspectedStubs = await listAllRows<TicketStubRow>(
    CORE_TABLES.TICKET_STUBS,
    [Query.equal('bingoCardId', inspected.$id), Query.orderAsc('slotNumber')],
    databaseId
  );

  // 4a. Verify Who Bought
  assert(inspectedTx, 'Transaction must be present');
  assert.strictEqual(inspectedTx.buyerName, 'Senior Capstone Bulk Delegation');
  assert.strictEqual(inspectedTx.buyerType, 'CSD_STUDENT');
  assert.strictEqual(inspectedTx.studentNumber, '2023-CS-9999');
  assert.strictEqual(inspectedTx.program, 'BSCS');
  assert.strictEqual(inspectedTx.yearAndSection, '4A');
  console.log('[PASS] Who Bought verified:', {
    name: inspectedTx.buyerName,
    type: inspectedTx.buyerType,
    program: inspectedTx.program,
    section: inspectedTx.yearAndSection,
  });

  // 4b. Verify Who Sold
  assert(processedByUser, 'ProcessedByUser (seller) must be present');
  assert.strictEqual(processedByUser.$id, adminUser.$id);
  assert.strictEqual(processedByUser.role, 'ADMIN');
  console.log('[PASS] Who Sold verified:', {
    seller: processedByUser.fullName,
    role: processedByUser.role,
    email: processedByUser.email,
  });

  // 4c. Verify Which is Voted (simulate 1 vote redemption)
  const firstStub = inspectedStubs[0];
  const boothList = await tablesDB.listRows<BoothRow>({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    queries: [Query.limit(1)],
  });
  const booth = boothList.rows[0] || null;
  assert(booth, 'Booth must exist');

  await tablesDB.updateRow({
    databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    rowId: firstStub.$id,
    data: { status: StubStatus.REDEEMED },
  });

  await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.VOTES,
    rowId: firstStub.$id,
    data: {
      ticketStubId: firstStub.$id,
      boothId: booth.$id,
      awardId: firstStub.awardId!,
      scannedByUserId: adminUser.$id,
    },
  });

  // Re-inspect to verify vote resolution
  const reInspectedStubs = await listAllRows<TicketStubRow>(
    CORE_TABLES.TICKET_STUBS,
    [Query.equal('bingoCardId', inspected.$id), Query.orderAsc('slotNumber')],
    databaseId
  );
  const votedStub = reInspectedStubs.find((s) => s.$id === firstStub.$id);
  assert(votedStub, 'Voted stub must exist');
  assert.strictEqual(votedStub.status, StubStatus.REDEEMED);

  const voteRecord = await tablesDB.getRow<VoteRow>({
    databaseId,
    tableId: CORE_TABLES.VOTES,
    rowId: votedStub.$id,
  });
  const voteBooth = await tablesDB.getRow<BoothRow>({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    rowId: voteRecord.boothId,
  });
  assert(voteRecord, 'Vote record must be linked to redeemed stub');
  assert.strictEqual(voteBooth.code, booth.code);
  assert.strictEqual(voteRecord.scannedByUserId, adminUser.$id);
  console.log('[PASS] Which is Voted verified: Stub Slot', votedStub.slotNumber, 'voted for Booth', voteBooth.code, `(${voteBooth.projectTitle})`);

  const unvotedStub = reInspectedStubs.find((s) => s.$id !== firstStub.$id);
  assert(unvotedStub, 'Unvoted stub must exist');
  assert.strictEqual(unvotedStub.status, StubStatus.ACTIVATED);
  const unvotedVoteList = await tablesDB.listRows<VoteRow>({
    databaseId,
    tableId: CORE_TABLES.VOTES,
    queries: [Query.equal('ticketStubId', unvotedStub.$id), Query.limit(1)],
  });
  assert.strictEqual(unvotedVoteList.rows[0] || null, null);
  console.log('[PASS] Unvoted Stub verified: Stub Slot', unvotedStub.slotNumber, 'remains ACTIVATED (not voted yet).');

  console.log('--- All Cards Admin Batch Deprecation & Inspection tests PASSED! ---');
}

runCardsAdminVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Verification failed:', err);
    process.exit(1);
  });
