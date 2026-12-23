import '@/lib/test/isolated-env';
import assert from 'node:assert';
import { ID, Query } from 'node-appwrite';
import {
  type AuditLogRow,
  type AwardRow,
  BatchStatus,
  type BingoCardRow,
  type BoothRow,
  CORE_TABLES,
  CardStatus,
  type EventConfigRow,
  type PdfBatchRow,
  type RegistrationTransactionRow,
  Role,
  StubStatus,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
} from '@/lib/db/tablesdb';
import { signSession } from '@/lib/auth/session';
import { buildScopedIdempotencyKey, deriveIdempotencyRowId } from '@/lib/security/idempotency';
import { encodeStubPayload, getVerifiedHmacSecret } from '@/lib/crypto/stub-tokens';
import { POST as postAdminConfig } from '@/app/api/admin/config/route';
import { POST as postRegistrationBind } from '@/app/api/registration/bind/route';
import { POST as postVote } from '@/app/api/vote/route';
import { POST as postBatchCards } from '@/app/api/admin/cards/batch/route';

interface MockUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  boothId: string | null;
}

interface StandardErrorResponse {
  success: boolean;
  error: string;
  message?: string;
}

interface ConfigSuccessResponse {
  success: boolean;
  config: {
    id: string;
    isRegistrationOpen: boolean;
    isVotingOpen: boolean;
    isAwardsLocked: boolean;
  };
}

interface BindSuccessResponse {
  success: boolean;
  message: string;
  transactionId: string;
  cardsActivatedCount: number;
  stubsActivatedCount: number;
}

interface VoteSuccessResponse {
  success: boolean;
  message: string;
  voteId: string;
  stubSerial: string;
  awardTitle: string;
  slotNumber: number;
  boothCode: string;
  totalVotesForAward: number;
}

// Intercept cookies from next/headers to supply tamper-proof signed session tokens during automated tests
let currentSessionToken: string | null = null;
const nextHeaders = require('next/headers');
nextHeaders.cookies = async () => ({
  get: (name: string) =>
    name === 'itech2027_session' && currentSessionToken
      ? { value: currentSessionToken }
      : undefined,
  set: () => {},
  delete: () => {},
});

async function setMockSession(user: MockUser): Promise<void> {

  const tablesDB = getTablesDB();
  const account = await tablesDB.getRow<UserRow>({
    databaseId: getCoreDatabaseId(),
    tableId: CORE_TABLES.USERS,
    rowId: user.id,
  });
  currentSessionToken = signSession({
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    boothId: account.boothId,
    accountVersion: account.$updatedAt,
  });
}

async function runRegistrationLifecycleGateVerification(): Promise<void> {

  console.log('=== Starting Registration Lifecycle Gate & Exclusive POS Activation E2E Test Suite ===\n');

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const secretKey = getVerifiedHmacSecret();
  const runId = Math.floor(1000 + Math.random() * 8000).toString();
  const card1Serial = `B27-T01-${runId}`;
  const card2Serial = `B27-T02-${runId}`;

  // 1. Resolve seed actors: Administrator, Registration Officer, and Exhibitor Booth
  const adminList = await tablesDB.listRows<UserRow>({
    databaseId,
    tableId: CORE_TABLES.USERS,
    queries: [Query.equal('role', Role.ADMIN), Query.limit(1)],
  });
  const adminRecord = adminList.rows[0] || null;
  assert(adminRecord, 'Prerequisite failed: Admin user must exist in the database');
  const adminUser: MockUser = {
    id: adminRecord.$id,
    email: adminRecord.email,
    fullName: adminRecord.fullName,
    role: adminRecord.role,
    boothId: adminRecord.boothId,
  };

  const regList = await tablesDB.listRows<UserRow>({
    databaseId,
    tableId: CORE_TABLES.USERS,
    queries: [Query.equal('role', Role.REGISTRATION), Query.limit(1)],
  });
  const regRecord = regList.rows[0] || null;
  const regUser: MockUser = regRecord
    ? {
        id: regRecord.$id,
        email: regRecord.email,
        fullName: regRecord.fullName,
        role: regRecord.role,
        boothId: regRecord.boothId,
      }
    : adminUser;

  const boothList = await tablesDB.listRows<BoothRow>({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    queries: [Query.equal('code', 'CS-01'), Query.limit(1)],
  });
  const boothRecord = boothList.rows[0] || null;
  assert(boothRecord, 'Prerequisite failed: Booth CS-01 must exist in the database');

  const exhibitorList = await tablesDB.listRows<UserRow>({
    databaseId,
    tableId: CORE_TABLES.USERS,
    queries: [Query.equal('boothId', boothRecord.$id), Query.equal('role', Role.EXHIBITOR), Query.limit(1)],
  });
  const exhibitorRecord = exhibitorList.rows[0] || null;
  const exhibitorUser: MockUser = exhibitorRecord
    ? {
        id: exhibitorRecord.$id,
        email: exhibitorRecord.email,
        fullName: exhibitorRecord.fullName,
        role: exhibitorRecord.role,
        boothId: exhibitorRecord.boothId,
      }
    : {
        id: adminUser.id,
        email: adminUser.email,
        fullName: adminUser.fullName,
        role: 'ADMIN',
        boothId: boothRecord.$id,
      };

  // 2. Capture initial EventConfig to safely restore during teardown, and record test start time
  const configList = await tablesDB.listRows<EventConfigRow>({
    databaseId,
    tableId: CORE_TABLES.EVENT_CONFIG,
    queries: [Query.limit(1)],
  });
  const initialConfig = configList.rows[0] || null;
  assert(initialConfig, 'Prerequisite failed: EventConfig record must exist in TablesDB');
  const initialRegistrationOpen = initialConfig.isRegistrationOpen;

  // Guarantee baseline starts with isRegistrationOpen: true so Vector 1 is a genuine state transition
  if (!initialConfig.isRegistrationOpen) {
    await tablesDB.updateRow({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: initialConfig.$id,
      data: { isRegistrationOpen: true },
    });
  }

  // 3. Create isolated test PDF batch with 2 cards and 12 inactive stubs
  const awardsList = await tablesDB.listRows<AwardRow>({
    databaseId,
    tableId: CORE_TABLES.AWARDS,
    queries: [Query.equal('isActive', true), Query.orderAsc('slotNumber'), Query.limit(6)],
  });
  const awards = awardsList.rows;
  assert(awards.length === 6, 'Prerequisite failed: Exactly 6 active awards must be configured');

  const testBatch = await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.PDF_BATCHES,
    rowId: ID.unique(),
    data: {
      batchNumber: 8880 + Number(runId) % 100,
      fileName: `test-gate-batch-${runId}.pdf`,
      totalCards: 2,
      totalSheets: 1,
      status: BatchStatus.COMPLETED,
    },
  });

  // Use Appwrite server clock from testBatch.$createdAt to avoid local-clock skew on $createdAt queries
  const testStartIso = testBatch.$createdAt;

  const card1 = await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    rowId: ID.unique(),
    data: {
      cardSerial: card1Serial,
      masterQrHash: `MASTER:${card1Serial}`,
      pdfBatchId: testBatch.$id,
      status: CardStatus.GENERATED,
    },
  });

  const card2 = await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    rowId: ID.unique(),
    data: {
      cardSerial: card2Serial,
      masterQrHash: `MASTER:${card2Serial}`,
      pdfBatchId: testBatch.$id,
      status: CardStatus.GENERATED,
    },
  });

  for (const award of awards) {
    await tablesDB.createRow<TicketStubRow>({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      rowId: ID.unique(),
      data: {
        bingoCardId: card1.$id,
        cardSerial: card1Serial,
        slotNumber: award.slotNumber,
        awardId: award.$id,
        stubSerial: `${card1Serial}-S${award.slotNumber}`,
        signatureHash: 'test-hash-sig',
        status: StubStatus.INACTIVE,
      },
    });

    await tablesDB.createRow<TicketStubRow>({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      rowId: ID.unique(),
      data: {
        bingoCardId: card2.$id,
        cardSerial: card2Serial,
        slotNumber: award.slotNumber,
        awardId: award.$id,
        stubSerial: `${card2Serial}-S${award.slotNumber}`,
        signatureHash: 'test-hash-sig',
        status: StubStatus.INACTIVE,
      },
    });
  }

  console.log(`[SETUP] Initialized test batch ${testBatch.$id} with Cards [${card1Serial}, ${card2Serial}] in GENERATED status.\n`);

  try {
    // -----------------------------------------------------------------------------------
    // Vector 1: Admin config toggles isRegistrationOpen: false via POST /api/admin/config
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 1: Admin config toggles isRegistrationOpen: false via POST /api/admin/config ---');
    await setMockSession(adminUser);

    const pauseReq = new Request('http://localhost/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isRegistrationOpen: false }),
    });

    const pauseRes = await postAdminConfig(pauseReq);
    assert.strictEqual(pauseRes.status, 200, 'Vector 1: Expected HTTP 200 from POST /api/admin/config');
    const pauseBody = (await pauseRes.json()) as ConfigSuccessResponse;
    assert.strictEqual(pauseBody.success, true, 'Vector 1: Response success must be true');
    assert.strictEqual(pauseBody.config.isRegistrationOpen, false, 'Vector 1: config.isRegistrationOpen must be false');
    console.log('[PASS] Vector 1: Successfully paused registration via Admin API with HTTP 200.\n');

    // -----------------------------------------------------------------------------------
    // Vector 2: Direct database persistence in TablesDB event_config table
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 2: Direct database persistence in EventConfig table ---');
    const dbConfigPausedList = await tablesDB.listRows<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      queries: [Query.limit(1)],
    });
    const dbConfigPaused = dbConfigPausedList.rows[0] || null;
    assert(dbConfigPaused, 'Vector 2: EventConfig must be present in database');
    assert.strictEqual(dbConfigPaused.isRegistrationOpen, false, 'Vector 2: TablesDB column isRegistrationOpen must be false');
    console.log('[PASS] Vector 2: Direct database query verified isRegistrationOpen === false in EventConfig.\n');

    // -----------------------------------------------------------------------------------
    // Vector 3: Audit log creation with action ADMIN_PAUSE_REGISTRATION
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 3: Audit log creation for ADMIN_PAUSE_REGISTRATION ---');
    const pauseAuditList = await tablesDB.listRows<AuditLogRow>({
      databaseId,
      tableId: CORE_TABLES.AUDIT_LOGS,
      queries: [
        Query.equal('action', 'ADMIN_PAUSE_REGISTRATION'),
        Query.equal('resource', 'SYSTEM_CONFIG'),
        Query.greaterThanEqual('$createdAt', testStartIso),
        Query.orderDesc('$createdAt'),
        Query.limit(1),
      ],
    });
    const pauseAudit = pauseAuditList.rows[0] || null;
    assert(pauseAudit, 'Vector 3: AuditLog row with action ADMIN_PAUSE_REGISTRATION must exist');
    assert.strictEqual(pauseAudit.actorRole, 'ADMIN', 'Vector 3: AuditLog actorRole must be ADMIN');
    console.log(`[PASS] Vector 3: Audit log entry verified: "${pauseAudit.summary}".\n`);

    // -----------------------------------------------------------------------------------
    // Vector 4: Defensive POS Gating with isRegistrationOpen: false
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 4: Defensive POS Gating (Closed Desk Rejection) ---');
    await setMockSession(regUser);

    const bindGatedReq = new Request('http://localhost/api/registration/bind', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'idempotency-key': `test-gate-pause-${runId}`,
      },
      body: JSON.stringify({
        buyerType: 'CSD_STUDENT',
        buyerName: 'Gated Test Purchaser',
        studentNumber: '2023-CS-0001',
        program: 'BSCS',
        yearAndSection: '3A',
        cardSerials: [card1Serial],
      }),
    });

    const bindGatedRes = await postRegistrationBind(bindGatedReq);
    assert.strictEqual(bindGatedRes.status, 403, 'Vector 4: Expected HTTP 403 Forbidden when registration is closed');
    const bindGatedBody = (await bindGatedRes.json()) as StandardErrorResponse;
    assert.strictEqual(bindGatedBody.success, false, 'Vector 4: Response success must be false');
    assert.strictEqual(bindGatedBody.error, 'REGISTRATION_CLOSED', 'Vector 4: Error code must be REGISTRATION_CLOSED');

    // Verify card and stubs remain strictly unmodified in TablesDB
    const card1AfterGateList = await tablesDB.listRows<BingoCardRow>({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [Query.equal('cardSerial', card1Serial), Query.limit(1)],
    });
    const card1AfterGate = card1AfterGateList.rows[0] || null;
    assert(card1AfterGate, 'Vector 4: Card 1 must exist');
    assert.strictEqual(card1AfterGate.status, CardStatus.GENERATED, 'Vector 4: Card 1 status must remain GENERATED');
    const card1AfterGateStubs = await listAllRows<TicketStubRow>(
      CORE_TABLES.TICKET_STUBS,
      [Query.equal('bingoCardId', card1AfterGate.$id)],
      databaseId
    );
    assert(
      card1AfterGateStubs.every((s) => s.status === StubStatus.INACTIVE),
      'Vector 4: All 6 stubs of Card 1 must remain INACTIVE'
    );

    const abortedTxList = await tablesDB.listRows<RegistrationTransactionRow>({
      databaseId,
      tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
      queries: [Query.equal('buyerName', 'Gated Test Purchaser'), Query.limit(1)],
    });
    const abortedTxCount = abortedTxList.total;
    assert.strictEqual(abortedTxCount, 0, 'Vector 4: Zero registration transactions must be created');
    console.log('[PASS] Vector 4: POS rejected bind request with HTTP 403 REGISTRATION_CLOSED; cards and stubs untouched.\n');

    // -----------------------------------------------------------------------------------
    // Vector 5: Admin config toggles isRegistrationOpen: true via POST /api/admin/config
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 5: Admin config toggles isRegistrationOpen: true via POST /api/admin/config ---');
    await setMockSession(adminUser);

    const openReq = new Request('http://localhost/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isRegistrationOpen: true }),
    });

    const openRes = await postAdminConfig(openReq);
    assert.strictEqual(openRes.status, 200, 'Vector 5: Expected HTTP 200 from POST /api/admin/config');
    const openBody = (await openRes.json()) as ConfigSuccessResponse;
    assert.strictEqual(openBody.success, true, 'Vector 5: Response success must be true');
    assert.strictEqual(openBody.config.isRegistrationOpen, true, 'Vector 5: config.isRegistrationOpen must be true');

    const dbConfigReopenedList = await tablesDB.listRows<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      queries: [Query.limit(1)],
    });
    const dbConfigReopened = dbConfigReopenedList.rows[0] || null;
    assert(dbConfigReopened, 'Vector 5: EventConfig must be present in database');
    assert.strictEqual(dbConfigReopened.isRegistrationOpen, true, 'Vector 5: TablesDB column isRegistrationOpen must be true');

    const openAuditList = await tablesDB.listRows<AuditLogRow>({
      databaseId,
      tableId: CORE_TABLES.AUDIT_LOGS,
      queries: [
        Query.equal('action', 'ADMIN_OPEN_REGISTRATION'),
        Query.equal('resource', 'SYSTEM_CONFIG'),
        Query.greaterThanEqual('$createdAt', testStartIso),
        Query.orderDesc('$createdAt'),
        Query.limit(1),
      ],
    });
    const openAudit = openAuditList.rows[0] || null;
    assert(openAudit, 'Vector 5: AuditLog row with action ADMIN_OPEN_REGISTRATION must exist');
    assert.strictEqual(openAudit.actorRole, 'ADMIN', 'Vector 5: AuditLog actorRole must be ADMIN');
    console.log('[PASS] Vector 5: Admin re-opened registration, verified DB persistence and ADMIN_OPEN_REGISTRATION audit.\n');

    // -----------------------------------------------------------------------------------
    // Vector 6: Exclusive POS Activation via POST /api/registration/bind
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 6: Exclusive POS Activation (Open Desk Binding) ---');
    await setMockSession(regUser);

    const bindOpenReq = new Request('http://localhost/api/registration/bind', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'idempotency-key': `test-gate-open-${runId}`,
      },
      body: JSON.stringify({
        buyerType: 'CSD_STUDENT',
        buyerName: 'Legitimate Registered Purchaser',
        studentNumber: '2023-CS-0002',
        program: 'BSCS',
        yearAndSection: '4A',
        cardSerials: [card1Serial],
      }),
    });

    const bindOpenRes = await postRegistrationBind(bindOpenReq);
    assert.strictEqual(bindOpenRes.status, 200, 'Vector 6: Expected HTTP 200 on valid registration bind');
    const bindOpenBody = (await bindOpenRes.json()) as BindSuccessResponse;
    assert.strictEqual(bindOpenBody.success, true, 'Vector 6: Response success must be true');
    assert.strictEqual(bindOpenBody.cardsActivatedCount, 1, 'Vector 6: Exactly 1 card activated');
    assert.strictEqual(bindOpenBody.stubsActivatedCount, 6, 'Vector 6: Exactly 6 stubs activated');

    const card1ActivatedList = await tablesDB.listRows<BingoCardRow>({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [Query.equal('cardSerial', card1Serial), Query.limit(1)],
    });
    const card1Activated = card1ActivatedList.rows[0] || null;
    assert(card1Activated, 'Vector 6: Card 1 must exist');
    assert.strictEqual(card1Activated.status, CardStatus.ACTIVATED, 'Vector 6: Card 1 status must be ACTIVATED');
    const card1ActivatedStubs = await listAllRows<TicketStubRow>(
      CORE_TABLES.TICKET_STUBS,
      [Query.equal('bingoCardId', card1Activated.$id)],
      databaseId
    );
    assert.strictEqual(card1ActivatedStubs.length, 6, 'Vector 6: Card 1 must have 6 stubs');
    assert(
      card1ActivatedStubs.every((s) => s.status === StubStatus.ACTIVATED),
      'Vector 6: All 6 attached stubs must transition to ACTIVATED'
    );
    assert(card1Activated.transactionId, 'Vector 6: Card 1 must link to RegistrationTransaction');
    const card1Tx = await tablesDB.getRow<RegistrationTransactionRow>({
      databaseId,
      tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
      rowId: card1Activated.transactionId,
    });
    assert.strictEqual(card1Tx.buyerName, 'Legitimate Registered Purchaser');
    console.log('[PASS] Vector 6: POS bind activated Card 1 and all 6 attached stubs with HTTP 200.\n');

    // -----------------------------------------------------------------------------------
    // Vector 7: Invariant Check at Voting Booth Scanner
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 7: Invariant Check at Voting Booth Scanner ---');
    await setMockSession(exhibitorUser);

    // 7a: Scan unactivated/unsold card stub (Card 2 Slot 1)
    const card2Stub1List = await tablesDB.listRows<TicketStubRow>({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      queries: [Query.equal('bingoCardId', card2.$id), Query.equal('slotNumber', 1), Query.limit(1)],
    });
    const card2Stub1 = card2Stub1List.rows[0] || null;
    assert(card2Stub1, 'Vector 7: Card 2 Slot 1 stub must exist');
    assert.strictEqual(card2Stub1.status, StubStatus.INACTIVE, 'Vector 7: Card 2 stub must remain INACTIVE');

    const unsoldQrPayload = encodeStubPayload(card2Stub1.stubSerial, 1, secretKey);
    const voteUnsoldReq = new Request('http://localhost/api/vote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'idempotency-key': `test-vote-unsold-${runId}`,
      },
      body: JSON.stringify({
        qrPayload: unsoldQrPayload,
        boothId: boothRecord.$id,
      }),
    });

    const voteUnsoldRes = await postVote(voteUnsoldReq);
    assert.strictEqual(voteUnsoldRes.status, 400, 'Vector 7a: Expected HTTP 400 when scanning unactivated stub');
    const voteUnsoldBody = (await voteUnsoldRes.json()) as StandardErrorResponse;
    assert.strictEqual(voteUnsoldBody.success, false, 'Vector 7a: Response success must be false');
    assert.strictEqual(voteUnsoldBody.error, 'TICKET_NOT_ACTIVATED', 'Vector 7a: Error code must be TICKET_NOT_ACTIVATED');

    const unsoldVoteList = await tablesDB.listRows<VoteRow>({
      databaseId,
      tableId: CORE_TABLES.VOTES,
      queries: [Query.equal('ticketStubId', card2Stub1.$id), Query.limit(1)],
    });
    assert.strictEqual(unsoldVoteList.total, 0, 'Vector 7a: Zero votes must be recorded for unsold stub');
    console.log('[PASS] Vector 7a: Unsold card stub scan correctly rejected with HTTP 400 TICKET_NOT_ACTIVATED.');

    // 7b: Scan newly activated card stub (Card 1 Slot 1)
    const card1Stub1List = await tablesDB.listRows<TicketStubRow>({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      queries: [Query.equal('bingoCardId', card1.$id), Query.equal('slotNumber', 1), Query.limit(1)],
    });
    const card1Stub1 = card1Stub1List.rows[0] || null;
    assert(card1Stub1, 'Vector 7: Card 1 Slot 1 stub must exist');
    assert.strictEqual(card1Stub1.status, StubStatus.ACTIVATED, 'Vector 7: Card 1 stub must be ACTIVATED');

    const activatedQrPayload = encodeStubPayload(card1Stub1.stubSerial, 1, secretKey);
    const voteActivatedReq = new Request('http://localhost/api/vote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'idempotency-key': `test-vote-act-${runId}`,
      },
      body: JSON.stringify({
        qrPayload: activatedQrPayload,
        boothId: boothRecord.$id,
      }),
    });

    const voteActivatedRes = await postVote(voteActivatedReq);
    assert.strictEqual(voteActivatedRes.status, 200, 'Vector 7b: Expected HTTP 200 on authorized activated stub scan');
    const voteActivatedBody = (await voteActivatedRes.json()) as VoteSuccessResponse;
    assert.strictEqual(voteActivatedBody.success, true, 'Vector 7b: Response success must be true');
    assert.strictEqual(voteActivatedBody.stubSerial, card1Stub1.stubSerial, 'Vector 7b: stubSerial must match');

    const stubAfterVote = await tablesDB.getRow<TicketStubRow>({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      rowId: card1Stub1.$id,
    });
    assert.strictEqual(stubAfterVote?.status, StubStatus.REDEEMED, 'Vector 7b: Stub status must transition to REDEEMED');
    const voteRecordList = await tablesDB.listRows<VoteRow>({
      databaseId,
      tableId: CORE_TABLES.VOTES,
      queries: [Query.equal('ticketStubId', card1Stub1.$id), Query.limit(1)],
    });
    assert(voteRecordList.rows[0], 'Vector 7b: Vote record must exist in TablesDB');
    console.log('[PASS] Vector 7b: Activated card stub scan succeeded with HTTP 200 and transitioned stub to REDEEMED.');

    // 7c: Scan the same stub a second time (Duplicate redemption defense)
    const voteDuplicateReq = new Request('http://localhost/api/vote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'idempotency-key': `test-vote-dup-${runId}`,
      },
      body: JSON.stringify({
        qrPayload: activatedQrPayload,
        boothId: boothRecord.$id,
      }),
    });

    const voteDuplicateRes = await postVote(voteDuplicateReq);
    assert.strictEqual(voteDuplicateRes.status, 409, 'Vector 7c: Expected HTTP 409 Conflict on duplicate redemption');
    const voteDuplicateBody = (await voteDuplicateRes.json()) as StandardErrorResponse;
    assert.strictEqual(voteDuplicateBody.success, false, 'Vector 7c: Response success must be false');
    assert.strictEqual(voteDuplicateBody.error, 'TICKET_ALREADY_REDEEMED', 'Vector 7c: Error code must be TICKET_ALREADY_REDEEMED');
    console.log('[PASS] Vector 7c: Duplicate stub scan correctly rejected with HTTP 409 TICKET_ALREADY_REDEEMED.\n');

    // -----------------------------------------------------------------------------------
    // Vector 8: Batch Activation Deprecation (HTTP 404 Not Found)
    // -----------------------------------------------------------------------------------
    console.log('--- Vector 8: Batch Activation Deprecation Verification ---');
    const batchReq = new Request('http://localhost/api/admin/cards/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batchId: testBatch.$id }),
    });

    const batchRes = await postBatchCards();
    assert.strictEqual(batchRes.status, 404, 'Vector 8: Deprecated batch activation route must return HTTP 404');
    const batchBody = (await batchRes.json()) as StandardErrorResponse;
    assert.strictEqual(batchBody.success, false, 'Vector 8: Response success must be false');
    assert.strictEqual(batchBody.error, 'NOT_FOUND', 'Vector 8: Error code must be NOT_FOUND');
    console.log('[PASS] Vector 8: POST /api/admin/cards/batch returned HTTP 404 NOT_FOUND.\n');

    console.log('===================================================================================');
    console.log('All 8 Registration Lifecycle Gate & Exclusive POS Vectors PASSED with 100% integrity!');
    console.log('===================================================================================\n');
  } finally {
    // Teardown: Restore original EventConfig setting and purge temporary test records
    console.log('[TEARDOWN] Restoring initial EventConfig and cleaning up test artifacts...');

    if (initialConfig) {
      await tablesDB.updateRow({
        databaseId,
        tableId: CORE_TABLES.EVENT_CONFIG,
        rowId: initialConfig.$id,
        data: { isRegistrationOpen: initialRegistrationOpen },
      });
    }

    const testCardIds = [card1.$id, card2.$id];
    const testStubs = await listAllRows<TicketStubRow>(
      CORE_TABLES.TICKET_STUBS,
      [Query.equal('bingoCardId', testCardIds)],
      databaseId
    );
    const testStubIds = testStubs.map((s) => s.$id);

    if (testStubIds.length > 0) {
      await tablesDB.deleteRows({
        databaseId,
        tableId: CORE_TABLES.VOTES,
        queries: [Query.equal('ticketStubId', testStubIds)],
      });
      await tablesDB.deleteRows({
        databaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        queries: [Query.equal('$id', testStubIds)],
      });
    }

    for (const cardId of testCardIds) {
      try {
        await tablesDB.deleteRow({
          databaseId,
          tableId: CORE_TABLES.CARD_ACTIVATIONS,
          rowId: cardId,
        });
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
    }

    await tablesDB.deleteRows({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [Query.equal('$id', testCardIds)],
    });

    await tablesDB.deleteRows({
      databaseId,
      tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
      queries: [Query.equal('buyerName', ['Gated Test Purchaser', 'Legitimate Registered Purchaser'])],
    });

    await tablesDB.deleteRow({
      databaseId,
      tableId: CORE_TABLES.PDF_BATCHES,
      rowId: testBatch.$id,
    });

    // Delete only this run's receipts: a time-based purge would also remove receipts that other
    // clients still need for safe retries
    const testReceiptIds = [
      buildScopedIdempotencyKey(`reg:${regUser.id}`, `test-gate-pause-${runId}`),
      buildScopedIdempotencyKey(`reg:${regUser.id}`, `test-gate-open-${runId}`),
      buildScopedIdempotencyKey(boothRecord.$id, `test-vote-unsold-${runId}`),
      buildScopedIdempotencyKey(boothRecord.$id, `test-vote-act-${runId}`),
      buildScopedIdempotencyKey(boothRecord.$id, `test-vote-dup-${runId}`),
    ].map(deriveIdempotencyRowId);

    await tablesDB.deleteRows({
      databaseId,
      tableId: CORE_TABLES.IDEMPOTENCY_LOGS,
      queries: [Query.equal('$id', testReceiptIds)],
    });

    await tablesDB.deleteRows({
      databaseId,
      tableId: CORE_TABLES.AUDIT_LOGS,
      queries: [
        Query.equal('resource', 'SYSTEM_CONFIG'),
        Query.equal('action', ['ADMIN_PAUSE_REGISTRATION', 'ADMIN_OPEN_REGISTRATION']),
        Query.greaterThanEqual('$createdAt', testStartIso),
      ],
    });

    console.log('[TEARDOWN] Cleanup completed successfully.\n');
  }
}

runRegistrationLifecycleGateVerification()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error('Registration lifecycle gate verification failed:', error);
    process.exit(1);
  });
