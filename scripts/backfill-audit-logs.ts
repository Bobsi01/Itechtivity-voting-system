import { ID, Query } from 'node-appwrite';
import {
  type AuditLogRow,
  type AwardRow,
  type BingoCardRow,
  type BoothRow,
  CORE_TABLES,
  type PdfBatchRow,
  type RegistrationTransactionRow,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
} from '@/lib/db/tablesdb';
import { createHumanReadableSummary } from '@/lib/audit/log';

async function backfillAuditLogs() {

  console.log('--- Starting Audit Logs Backfill & Synthesis ---');

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const [users, booths, awards, cards, stubs, existingLogs] = await Promise.all([
    listAllRows<UserRow>(CORE_TABLES.USERS, [], databaseId),
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [], databaseId),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [], databaseId),
    listAllRows<BingoCardRow>(CORE_TABLES.BINGO_CARDS, [], databaseId),
    listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [], databaseId),
    listAllRows<AuditLogRow>(CORE_TABLES.AUDIT_LOGS, [], databaseId),
  ]);

  const userById = new Map(users.map((u) => [u.$id, u]));
  const boothById = new Map(booths.map((b) => [b.$id, b]));
  const awardById = new Map(awards.map((a) => [a.$id, a]));
  const stubById = new Map(stubs.map((s) => [s.$id, s]));

  const cardsByTxId = new Map<string, string[]>();
  for (const card of cards) {
    if (!card.transactionId) continue;
    const list = cardsByTxId.get(card.transactionId) || [];
    list.push(card.cardSerial);
    cardsByTxId.set(card.transactionId, list);
  }

  const hasExistingLog = (action: string, targetId: string) =>
    existingLogs.some((log) => log.action === action && (log.details || '').includes(targetId));

  // 1. Backfill Registration Transactions
  const transactions = await listAllRows<RegistrationTransactionRow>(
    CORE_TABLES.REGISTRATION_TRANSACTIONS,
    [Query.orderAsc('$createdAt')],
    databaseId
  );

  console.log(`Found ${transactions.length} registration transactions...`);
  let regCount = 0;

  for (const tx of transactions) {
    if (!hasExistingLog('REGISTRATION_BIND', tx.$id)) {
      const processedByUser = userById.get(tx.processedByUserId);
      const serials = cardsByTxId.get(tx.$id) || [];
      const summary = createHumanReadableSummary('REGISTRATION_BIND', {
        actorName: processedByUser?.fullName || 'Registration Staff',
        actorRole: processedByUser?.role || 'REGISTRATION',
        buyerName: tx.buyerName,
        studentNumber: tx.studentNumber,
        programSection: [tx.program, tx.yearAndSection].filter(Boolean).join(' ') || null,
        cardCount: tx.quantityBought,
        serials,
        paymentMethod: 'CASH',
        amount: tx.quantityBought * 50,
      });

      await tablesDB.createRow({
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        rowId: ID.unique(),
        data: {
          userId: tx.processedByUserId,
          actorName: processedByUser?.fullName || 'Registration Staff',
          actorEmail: processedByUser?.email || 'reg@itech2027.edu',
          actorRole: processedByUser?.role || 'REGISTRATION',
          action: 'REGISTRATION_BIND',
          resource: 'REGISTRATION',
          summary,
          details: JSON.stringify({
            transactionId: tx.$id,
            buyerType: tx.buyerType,
            buyerName: tx.buyerName,
            studentNumber: tx.studentNumber,
            program: tx.program,
            yearAndSection: tx.yearAndSection,
            affiliation: tx.affiliation,
            quantity: tx.quantityBought,
            serials,
            paymentMethod: 'CASH',
            amountPaid: tx.quantityBought * 50,
          }),
          ipAddress: '127.0.0.1',
        },
      });
      regCount += 1;
    }
  }
  console.log(`Created ${regCount} registration audit log entries.`);

  // 2. Backfill Votes
  const votes = await listAllRows<VoteRow>(
    CORE_TABLES.VOTES,
    [Query.orderAsc('$createdAt')],
    databaseId
  );

  console.log(`Found ${votes.length} votes...`);
  let voteCount = 0;

  for (const v of votes) {
    if (!hasExistingLog('VOTE_CAST', v.$id)) {
      const booth = boothById.get(v.boothId);
      const award = awardById.get(v.awardId);
      const stub = stubById.get(v.ticketStubId);
      const scannedByUser = userById.get(v.scannedByUserId);
      const boothCode = booth?.code || 'UNKNOWN';
      const stubSerial = v.stubSerial || stub?.stubSerial || 'UNKNOWN';
      const awardTitle = v.awardTitle || award?.title || 'Unknown Award';

      const summary = createHumanReadableSummary('VOTE_CAST', {
        boothCode,
        projectTitle: booth?.projectTitle || 'Unknown Project',
        stubSerial,
        awardTitle,
        slotNumber: award?.slotNumber ?? 0,
      });

      await tablesDB.createRow({
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        rowId: ID.unique(),
        data: {
          userId: v.scannedByUserId,
          actorName: scannedByUser?.fullName || `${boothCode} Staff`,
          actorEmail: scannedByUser?.email || `booth.${boothCode.toLowerCase()}@itech2027.edu`,
          actorRole: 'EXHIBITOR',
          action: 'VOTE_CAST',
          resource: 'VOTING',
          summary,
          details: JSON.stringify({
            voteId: v.$id,
            ticketStubId: v.ticketStubId,
            stubSerial,
            boothId: v.boothId,
            boothCode,
            awardId: v.awardId,
            awardTitle,
            slotNumber: award?.slotNumber ?? 0,
          }),
          ipAddress: '127.0.0.1',
        },
      });
      voteCount += 1;
    }
  }
  console.log(`Created ${voteCount} vote audit log entries.`);

  // 3. Backfill PDF Batches
  const batches = await listAllRows<PdfBatchRow>(
    CORE_TABLES.PDF_BATCHES,
    [Query.orderAsc('$createdAt')],
    databaseId
  );

  console.log(`Found ${batches.length} PDF batches...`);
  let batchCount = 0;

  for (const b of batches) {
    if (!hasExistingLog('PRODUCTION_GENERATE_BATCH', b.$id)) {
      const summary = createHumanReadableSummary('PRODUCTION_GENERATE_BATCH', {
        actorName: 'Production Team',
        actorRole: 'PRODUCTION',
        batchNumber: b.batchNumber,
        totalCards: b.totalCards,
        totalSheets: b.totalSheets,
      });

      await tablesDB.createRow({
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        rowId: ID.unique(),
        data: {
          actorName: 'Production Staff',
          actorEmail: 'prod@itech2027.edu',
          actorRole: 'PRODUCTION',
          action: 'PRODUCTION_GENERATE_BATCH',
          resource: 'PRODUCTION',
          summary,
          details: JSON.stringify({
            batchId: b.$id,
            batchNumber: b.batchNumber,
            totalCards: b.totalCards,
            totalSheets: b.totalSheets,
            fileName: b.fileName,
          }),
          ipAddress: '127.0.0.1',
        },
      });
      batchCount += 1;
    }
  }
  console.log(`Created ${batchCount} production batch audit log entries.`);

  console.log('--- Audit Logs Backfill Completed Successfully ---');
}

backfillAuditLogs()
  .catch((err) => {
    console.error('Audit log backfill failed:', err);
    process.exit(1);
  });
