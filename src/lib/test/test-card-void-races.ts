import '@/lib/test/isolated-env';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ID, Query } from 'node-appwrite';
import {
  type AwardRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type EventConfigRow,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
  BatchStatus,
  buildStubClaimOperation,
  CardStatus,
  CORE_TABLES,
  deriveTallyRowId,
  getCoreDatabaseId,
  getTablesDB,
  isTransactionConflictError,
  listAllRows,
  Role,
  stageOperations,
  StubStatus,
} from '@/lib/db/tablesdb';
import { signSession } from '@/lib/auth/session';
import { encodeStubPayload, getVerifiedHmacSecret } from '@/lib/crypto/stub-tokens';
import { rateLimiter } from '@/lib/security/rate-limiter';
import { POST as postVote } from '@/app/api/vote/route';
import { PATCH as patchCard } from '@/app/api/admin/cards/route';
import { POST as postRefund } from '@/app/api/admin/cards/refund/route';

// Proves against a real TablesDB what the fake transactions in test-card-void.ts can only model:
// how Appwrite resolves votes, voids and restores that commit at the same moment.

const RACE_CARDS = 60;
const RACE_WIDTH = 6;

const tablesDB = getTablesDB();
const databaseId = getCoreDatabaseId();
const runId = Date.now().toString(36);
const startedAt = new Date().toISOString();
const boothId = `qa-void-${runId}`;
const batchId = `qa-void-batch-${runId}`;
const saleId = `qa-void-sale-${runId}`;
const boothUserId = `qa-void-user-${runId}`;

let sessionToken = '';
let boothToken = '';
// Votes come from the booth's account while the administrator voids, so each request keeps its own cookie.
const requestToken = new AsyncLocalStorage<string>();
let adminId = '';
let awards: AwardRow[] = [];
const cardIds: string[] = [];

const nextHeaders = require('next/headers') as { cookies: unknown };
nextHeaders.cookies = async () => ({
  get: (name: string) => (name === 'itech2027_session' ? { value: requestToken.getStore() ?? sessionToken } : undefined),
  set: () => undefined,
  delete: () => undefined,
});
rateLimiter.check = () => ({ allowed: true });

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface CardFixture {
  id: string;
  serial: string;
}

async function createSoldCards(count: number, label: string): Promise<CardFixture[]> {

  const cards = Array.from({ length: count }, (_, index) => ({
    id: ID.unique(),
    serial: `QV${label}-${runId.toUpperCase()}-${String(index).padStart(4, '0')}`,
  }));
  await tablesDB.createRows({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    rows: cards.map((card) => ({
      $id: card.id,
      cardSerial: card.serial,
      masterQrHash: `MASTER:${card.serial}`,
      pdfBatchId: batchId,
      transactionId: saleId,
      status: CardStatus.ACTIVATED,
    })),
  });

  const stubs = cards.flatMap((card) => awards.map((award) => ({
    $id: ID.unique(),
    bingoCardId: card.id,
    cardSerial: card.serial,
    slotNumber: award.slotNumber,
    awardId: award.$id,
    stubSerial: `${card.serial}-S${award.slotNumber}`,
    signatureHash: 'qa-void-race',
    status: StubStatus.ACTIVATED,
  })));
  for (let start = 0; start < stubs.length; start += 100) {
    await tablesDB.createRows({ databaseId, tableId: CORE_TABLES.TICKET_STUBS, rows: stubs.slice(start, start + 100) });
  }

  cardIds.push(...cards.map((card) => card.id));
  return cards;
}

async function vote(card: CardFixture, slotNumber: number): Promise<{ status: number; error?: string }> {

  const response = await requestToken.run(boothToken, () => postVote(new Request('http://localhost/api/vote', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `qa-void-${ID.unique()}` },
    body: JSON.stringify({
      qrPayload: encodeStubPayload(`${card.serial}-S${slotNumber}`, slotNumber, getVerifiedHmacSecret()),
      boothId,
    }),
  })));
  const body = await response.json() as { error?: string };
  return { status: response.status, error: body.error };
}

async function changeCard(card: CardFixture, action: 'VOID' | 'RESTORE') {

  const response = await patchCard(new Request('http://localhost/api/admin/cards', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cardId: card.id, action }),
  }));
  const body = await response.json() as { changed?: boolean; voteCount?: number };
  return { status: response.status, ...body };
}

async function readTally(awardId: string): Promise<number> {

  const rows = await listAllRows<BoothAwardTallyRow>(CORE_TABLES.BOOTH_AWARD_TALLIES, [
    Query.equal('boothId', boothId),
    Query.equal('awardId', awardId),
  ]);
  return rows[0]?.voteCount ?? 0;
}

const readStubs = (cards: CardFixture[]) =>
  listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [Query.equal('bingoCardId', cards.map((card) => card.id))]);

async function assertTalliesMatchCountedStubs(label: string): Promise<void> {

  const redeemed = await listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [
    Query.equal('bingoCardId', cardIds),
    Query.equal('status', StubStatus.REDEEMED),
  ]);
  for (const award of awards) {
    assert.equal(
      await readTally(award.$id),
      redeemed.filter((stub) => stub.awardId === award.$id).length,
      `${label}: slot ${award.slotNumber} tally equals its counted stubs`
    );
  }
}

async function runInGroups<T>(items: T[], work: (item: T, index: number) => Promise<void>): Promise<void> {

  for (let start = 0; start < items.length; start += RACE_WIDTH) {
    await Promise.all(items.slice(start, start + RACE_WIDTH).map((item, offset) => work(item, start + offset)));
  }
}

async function testDecrementToZero(): Promise<void> {

  const [card] = await createSoldCards(1, 'ZERO');
  assert.equal((await vote(card, 1)).status, 200);
  assert.equal(await readTally(awards[0].$id), 1);

  const voided = await changeCard(card, 'VOID');
  assert.deepEqual([voided.status, voided.changed, voided.voteCount], [200, true, 1]);
  assert.equal(await readTally(awards[0].$id), 0, 'the last vote leaves exactly zero');

  const restored = await changeCard(card, 'RESTORE');
  assert.deepEqual([restored.status, restored.changed, restored.voteCount], [200, true, 1]);
  assert.equal(await readTally(awards[0].$id), 1);
  assert.equal((await vote(card, 1)).error, 'TICKET_ALREADY_REDEEMED', 'a restored vote cannot be cast again');
  await assertTalliesMatchCountedStubs('decrement to zero');
  console.log('PASS a void takes a tally from 1 to exactly 0 and a restore puts it back.');
}

async function testDuplicateClaimConflicts(): Promise<void> {

  const [card] = await createSoldCards(1, 'CLAIM');
  const [stub] = await readStubs([card]);
  const open = await Promise.all([1, 2].map(() => tablesDB.createTransaction({ ttl: 60 })));
  for (const transaction of open) {
    await stageOperations({ tablesDB, databaseId, transactionId: transaction.$id }, [buildStubClaimOperation(stub)]);
  }

  const results = await Promise.allSettled(
    open.map((transaction) => tablesDB.updateTransaction({ transactionId: transaction.$id, commit: true }))
  );
  const refused = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  assert.equal(refused.length, 1, 'exactly one of two equal claims commits');
  assert.ok(isTransactionConflictError(refused[0].reason), `the loser is retried, got ${String(refused[0].reason?.type)}`);
  console.log('PASS two transactions with the same stub claim: one commits, the other gets a retryable conflict.');
}

async function testRelativeTallyChanges(): Promise<void> {

  const rowId = deriveTallyRowId(boothId, 'qa-relative');
  const tableId = CORE_TABLES.BOOTH_AWARD_TALLIES;
  await tablesDB.createRow({ databaseId, tableId, rowId, data: { boothId, awardId: 'qa-relative', voteCount: 50 } });

  const commit = async (index: number): Promise<void> => {
    const transaction = await tablesDB.createTransaction({ ttl: 60 });
    await stageOperations({ tablesDB, databaseId, transactionId: transaction.$id }, [index % 2 === 0
      ? { action: 'increment', tableId, rowId, data: { column: 'voteCount', value: 3 } }
      : { action: 'decrement', tableId, rowId, data: { column: 'voteCount', value: 1, min: 0 } }]);
    await tablesDB.updateTransaction({ transactionId: transaction.$id, commit: true });
  };
  await Promise.all(Array.from({ length: 12 }, (_, index) => commit(index)));

  const row = await tablesDB.getRow<BoothAwardTallyRow>({ databaseId, tableId, rowId });
  assert.equal(row.voteCount, 50 + 6 * 3 - 6, 'every simultaneous add and subtract is applied');
  console.log('PASS twelve simultaneous adds and subtracts on one tally are all applied.');
}

async function testVoteAgainstVoid(): Promise<void> {

  const cards = await createSoldCards(RACE_CARDS, 'RACE');
  const votes = new Map<string, { status: number; error?: string }>();

  await runInGroups(cards, async (card, index) => {
    // Negative lead starts the void first, positive lead starts the vote first
    const lead = (index % 21) * 10 - 100;
    const [voteResult, voidResult] = await Promise.all([
      pause(Math.max(0, -lead)).then(() => vote(card, (index % 6) + 1)),
      pause(Math.max(0, lead)).then(() => changeCard(card, 'VOID')),
    ]);
    votes.set(card.id, voteResult);
    assert.equal(voidResult.status, 200, `${card.serial}: void succeeds`);
    assert.ok(voteResult.status === 200 || voteResult.error === 'CARD_VOIDED', `${card.serial}: vote answered ${voteResult.status} ${voteResult.error}`);
    assert.equal(voidResult.voteCount, voteResult.status === 200 ? 1 : 0, `${card.serial}: the void removed exactly the vote that was cast`);
  });

  const accepted = [...votes.values()].filter((result) => result.status === 200).length;
  assert.ok(accepted > 0 && accepted < cards.length, `both orders must happen for this to prove anything, accepted ${accepted}`);
  assert.ok((await readStubs(cards)).every((stub) => stub.status === StubStatus.VOID), 'no stub of a void card is left usable or counted');
  await assertTalliesMatchCountedStubs('after the voids');

  await runInGroups(cards, async (card) => {
    const restored = await changeCard(card, 'RESTORE');
    assert.equal(restored.status, 200);
    assert.equal(restored.voteCount, votes.get(card.id)?.status === 200 ? 1 : 0, `${card.serial}: the restore puts back what was cast`);
  });
  const rows = await listAllRows<VoteRow>(CORE_TABLES.VOTES, [Query.equal('boothId', boothId)]);
  const redeemed = (await readStubs(cards)).filter((stub) => stub.status === StubStatus.REDEEMED);
  assert.equal(redeemed.length, accepted);
  assert.equal(rows.filter((row) => redeemed.some((stub) => stub.$id === row.ticketStubId)).length, accepted);
  await assertTalliesMatchCountedStubs('after the restores');
  console.log(`PASS ${cards.length} votes racing a void: ${accepted} counted then removed, ${cards.length - accepted} refused, none counted twice.`);
}

async function testRepeatedChanges(): Promise<void> {

  const cards = await createSoldCards(12, 'TWICE');
  await runInGroups(cards, async (card, index) => {
    assert.equal((await vote(card, (index % 6) + 1)).status, 200);
    for (const action of ['VOID', 'RESTORE'] as const) {
      const both = await Promise.all([changeCard(card, action), changeCard(card, action)]);
      assert.deepEqual(both.map((result) => result.status), [200, 200], `${card.serial}: ${action} twice`);
      assert.equal(both.filter((result) => result.changed).length, 1, `${card.serial}: only one ${action} takes effect`);
    }
  });

  const audits = await listAllRows(CORE_TABLES.AUDIT_LOGS, [
    Query.equal('action', ['ADMIN_VOID_CARD', 'ADMIN_RESTORE_CARD']),
    Query.greaterThanEqual('$createdAt', startedAt),
  ]) as unknown as Array<{ details?: string | null }>;
  for (const card of cards) {
    assert.equal(audits.filter((row) => row.details?.includes(card.id)).length, 2, `${card.serial}: one audit entry per change`);
  }
  await assertTalliesMatchCountedStubs('after repeated changes');
  console.log('PASS the same void or restore sent twice at once takes effect once and is audited once.');
}

async function refundCard(card: CardFixture): Promise<{ status: number; changed?: boolean; error?: string }> {

  const response = await postRefund(new Request('http://localhost/api/admin/cards/refund', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cardId: card.id }),
  }));
  const body = await response.json() as { changed?: boolean; error?: string };
  return { status: response.status, ...body };
}

async function testRefundAgainstRestore(): Promise<void> {

  const cards = await createSoldCards(24, 'REFUND');
  await tablesDB.createRow({
    databaseId, tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS, rowId: saleId,
    data: { buyerName: '[QA-TEST] Refund', buyerType: 'VISITOR', processedByUserId: adminId, quantityBought: cards.length, paymentMethod: 'CASH', amountPaid: cards.length * 50 },
  });

  let refundedCount = 0;
  await runInGroups(cards, async (card, index) => {
    assert.equal((await changeCard(card, 'VOID')).status, 200);
    // A restore reads more rows than a refund, so most rounds hold the refund back
    const lead = 100 - (index % 6) * 100;
    const [refund, repeat, restore] = await Promise.all([
      pause(Math.max(0, -lead)).then(() => refundCard(card)),
      pause(Math.max(0, -lead)).then(() => refundCard(card)),
      pause(Math.max(0, lead)).then(() => changeCard(card, 'RESTORE')),
    ]);
    const label = `${card.serial}: ${JSON.stringify({ refund, repeat, restore })}`;
    assert.ok([refund, repeat, restore].every((result) => result.status === 200 || result.status === 409), label);

    const row = await tablesDB.getRow<BingoCardRow>({ databaseId, tableId: CORE_TABLES.BINGO_CARDS, rowId: card.id });
    const isRefunded = row.refundedAmount === 50;
    assert.equal(row.status, isRefunded ? CardStatus.VOID : CardStatus.ACTIVATED, `refunded or working, never both: ${label}`);
    assert.equal(restore.status, isRefunded ? 409 : 200, label);
    assert.equal([refund, repeat].filter((result) => result.changed).length, isRefunded ? 1 : 0, `one refund at most: ${label}`);
    if (isRefunded) refundedCount += 1;
  });
  assert.ok(refundedCount > 0 && refundedCount < cards.length, `both orders must happen, refunded ${refundedCount}`);
  await assertTalliesMatchCountedStubs('after the refunds');
  console.log(`PASS ${cards.length} double refunds racing a restore: ${refundedCount} refunded once, ${cards.length - refundedCount} restored, never both.`);
}

async function removeOwnRows(): Promise<void> {

  const remove = (tableId: string, queries: string[]) => tablesDB.deleteRows({ databaseId, tableId, queries });
  await remove(CORE_TABLES.VOTES, [Query.equal('boothId', boothId)]);
  await remove(CORE_TABLES.BOOTH_AWARD_TALLIES, [Query.equal('boothId', boothId)]);
  for (let start = 0; start < cardIds.length; start += 25) {
    const ids = cardIds.slice(start, start + 25);
    await remove(CORE_TABLES.TICKET_STUBS, [Query.equal('bingoCardId', ids)]);
    await remove(CORE_TABLES.BINGO_CARDS, [Query.equal('$id', ids)]);
  }
  await remove(CORE_TABLES.REGISTRATION_TRANSACTIONS, [Query.equal('$id', saleId)]);
  await remove(CORE_TABLES.PDF_BATCHES, [Query.equal('$id', batchId)]);
  await remove(CORE_TABLES.USERS, [Query.equal('$id', boothUserId)]);
  await remove(CORE_TABLES.BOOTHS, [Query.equal('$id', boothId)]);
  await remove(CORE_TABLES.IDEMPOTENCY_LOGS, [Query.greaterThanEqual('$createdAt', startedAt)]);
  await remove(CORE_TABLES.AUDIT_LOGS, [Query.equal('resource', ['VOTING', 'CARDS']), Query.greaterThanEqual('$createdAt', startedAt)]);
}

async function main(): Promise<void> {

  const [admins, awardRows, configs] = await Promise.all([
    listAllRows<UserRow>(CORE_TABLES.USERS, [Query.equal('role', Role.ADMIN)]),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.equal('isActive', true), Query.orderAsc('slotNumber')]),
    listAllRows<EventConfigRow>(CORE_TABLES.EVENT_CONFIG),
  ]);
  const admin = admins[0];
  const config = configs.find((row) => row.$id === 'singleton') ?? configs[0];
  assert.ok(admin && config, 'seed the local database first');
  assert.equal(awardRows.length, 6, 'six active awards are needed');
  awards = awardRows;
  adminId = admin.$id;
  sessionToken = signSession({
    userId: admin.$id, email: admin.email, fullName: admin.fullName, role: admin.role, boothId: admin.boothId, accountVersion: admin.$updatedAt,
  });

  const setVoting = (isVotingOpen: boolean) =>
    tablesDB.updateRow({ databaseId, tableId: CORE_TABLES.EVENT_CONFIG, rowId: config.$id, data: { isVotingOpen } });

  try {
    await tablesDB.createRow({ databaseId, tableId: CORE_TABLES.BOOTHS, rowId: boothId, data: { code: `QV${runId}`.slice(0, 10), projectTitle: '[QA-TEST] Void races', capstoneCategory: 'QA' } });
    const boothUser = await tablesDB.createRow<UserRow>({
      databaseId,
      tableId: CORE_TABLES.USERS,
      rowId: boothUserId,
      data: { email: `${boothUserId}@example.test`, fullName: '[QA-TEST] Void races', passwordHash: 'no-sign-in', role: Role.EXHIBITOR, boothId },
    });
    boothToken = signSession({
      userId: boothUser.$id, email: boothUser.email, fullName: boothUser.fullName, role: boothUser.role, boothId, accountVersion: boothUser.$updatedAt,
    });
    await tablesDB.createRow({ databaseId, tableId: CORE_TABLES.PDF_BATCHES, rowId: batchId, data: { batchNumber: 9000 + Math.floor(Math.random() * 900), fileName: `${batchId}.pdf`, totalCards: 4, totalSheets: 1, status: BatchStatus.COMPLETED } });
    await setVoting(true);

    await testDecrementToZero();
    await testDuplicateClaimConflicts();
    await testRelativeTallyChanges();
    await testVoteAgainstVoid();
    await testRepeatedChanges();
    await testRefundAgainstRestore();
  } finally {
    await setVoting(config.isVotingOpen);
    await removeOwnRows();
  }
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error('FAIL test-card-void-races', error);
  process.exit(1);
});
