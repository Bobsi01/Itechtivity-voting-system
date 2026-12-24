import '@/lib/test/isolated-env';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { ID, Query } from 'node-appwrite';
import {
  type AcademicProgramRow,
  type AwardRow,
  type BingoCardRow,
  type BoothRow,
  CORE_TABLES,
  CardStatus,
  type EventConfigRow,
  type IdempotencyLogRow,
  type RegistrationTransactionRow,
  Role,
  StubStatus,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
  getCoreDatabaseId,
  getTablesDB,
} from '../db/tablesdb';
import { encodeStubPayload, generateStubSignature } from '../crypto/stub-tokens';

const tablesDB = getTablesDB();
const databaseId = getCoreDatabaseId();
const base = 'http://127.0.0.1:3310';
const secret = 'audit-hmac-539bfe825ee34e0dae4b1400a6f48ec0';
const suffix = crypto.randomBytes(4).toString('hex');
const fixturePassword = crypto.randomUUID();
type Json = { [key: string]: unknown };
async function request(path: string, cookie = '', body?: object | string, key?: string, method?: string) {
  const response = await fetch(base + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { cookie, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const data = await response.json() as Json;
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] || '' };
}
async function main() {
  const booth = await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    rowId: ID.unique(),
    data: { code: `QA${suffix}`, projectTitle: 'Isolated QA', capstoneCategory: 'BSCS' },
  });
  const booth2 = await tablesDB.createRow({
    databaseId,
    tableId: CORE_TABLES.BOOTHS,
    rowId: ID.unique(),
    data: { code: `QB${suffix}`, projectTitle: 'Isolated QA second', capstoneCategory: 'BSCS' },
  });
  const cookies = new Map<Role, string>();
  const users = new Map<Role, string>();
  for (const role of ['ADMIN', 'PRODUCTION', 'REGISTRATION', 'EXHIBITOR'] as Role[]) {
    const email = `${role.toLowerCase()}-${suffix}@qa.example.test`;
    const user = await tablesDB.createRow<UserRow>({
      databaseId,
      tableId: CORE_TABLES.USERS,
      rowId: ID.unique(),
      data: {
        email,
        fullName: 'Isolated QA',
        passwordHash: await bcrypt.hash(fixturePassword, 10),
        role,
        boothId: role === 'EXHIBITOR' ? booth.$id : null,
      },
    });
    users.set(role, user.$id);
    const login = await request('/api/auth/login', '', { email, password: fixturePassword });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert(login.cookie);
    cookies.set(role, login.cookie);
  }
  console.log('PASS four roles authenticated through HTTP login');
  const awardList = await tablesDB.listRows<AwardRow>({
    databaseId,
    tableId: CORE_TABLES.AWARDS,
    queries: [Query.equal('isActive', true), Query.limit(1)],
  });
  const award = awardList.rows[0];
  assert(award, 'Active award required');
  const cards: string[] = [];
  for (let index = 1; index <= 7; index++) {
    const serial = `Q27-Q${suffix.toUpperCase()}-${String(index).padStart(4, '0')}`;
    cards.push(serial);
    const stubSerial = `${serial}-S${award.slotNumber}`;
    const cardRow = await tablesDB.createRow({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      rowId: ID.unique(),
      data: { cardSerial: serial, masterQrHash: `MASTER:${serial}`, status: CardStatus.GENERATED },
    });
    await tablesDB.createRow({
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      rowId: ID.unique(),
      data: {
        bingoCardId: cardRow.$id,
        cardSerial: serial,
        slotNumber: award.slotNumber,
        awardId: award.$id,
        stubSerial,
        signatureHash: generateStubSignature(stubSerial, award.slotNumber, secret),
        status: StubStatus.INACTIVE,
      },
    });
  }
  const reg = cookies.get('REGISTRATION')!;
  const exhibitor = cookies.get('EXHIBITOR')!;
  const bindBody = (card: string) => ({ buyerType: 'VISITOR', buyerName: `Private Buyer ${suffix}`, affiliation: 'Private Affiliation', contactInfo: 'private-contact', cardSerials: [card] });
  const voteBody = (card: string, target = booth.$id) => ({ boothId: target, qrPayload: encodeStubPayload(`${card}-S${award.slotNumber}`, award.slotNumber, secret) });
  const regKey = `qa-reg-${suffix}`;
  const regRace = await Promise.all([request('/api/registration/bind', reg, bindBody(cards[0]), regKey), request('/api/registration/bind', reg, bindBody(cards[1]), regKey)]);
  assert.deepEqual(regRace.map(result => result.status).sort(), [200, 409]);
  const regTxCount = await tablesDB.listRows<RegistrationTransactionRow>({
    databaseId,
    tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
    queries: [Query.equal('processedByUserId', users.get('REGISTRATION')!), Query.limit(1)],
  });
  assert.equal(regTxCount.total, 1);
  console.log('PASS distinct registration same-key race: 200/409; one transaction');
  const active = regRace[0].status === 200 ? cards[0] : cards[1];
  const replayReg = await request('/api/registration/bind', reg, bindBody(active), regKey);
  assert.deepEqual(replayReg.data, regRace.find(result => result.status === 200)!.data);
  for (const card of cards.slice(2, 5)) assert.equal((await request('/api/registration/bind', reg, bindBody(card), `bind-${card}`)).status, 200);
  const voteKey = `qa-vote-${suffix}`;
  const voteRace = await Promise.all([request('/api/vote', exhibitor, voteBody(cards[2]), voteKey), request('/api/vote', exhibitor, voteBody(cards[3]), voteKey)]);
  assert.deepEqual(voteRace.map(result => result.status).sort(), [200, 409]);
  const voteCount1 = await tablesDB.listRows<VoteRow>({
    databaseId,
    tableId: CORE_TABLES.VOTES,
    queries: [Query.equal('boothId', booth.$id), Query.limit(1)],
  });
  assert.equal(voteCount1.total, 1);
  console.log('PASS distinct vote same-key race: 200/409; one vote');
  const voted = voteRace[0].status === 200 ? cards[2] : cards[3];
  const sameKey = `same-vote-${suffix}`;
  const sameRace = await Promise.all([request('/api/vote', exhibitor, voteBody(active), sameKey), request('/api/vote', exhibitor, voteBody(active), sameKey)]);
  assert.deepEqual(sameRace.map(result => result.status), [200, 200]);
  assert.deepEqual(sameRace[0].data, sameRace[1].data);
  console.log('PASS same payload race: identical receipt, exactly one additional vote');
  for (const path of ['/api/vote', '/api/registration/bind']) {
    const cookie = path.includes('vote') ? exhibitor : reg;
    assert.equal((await request(path, cookie, '{broken', `raw-${suffix}`)).status, 400);
    assert.equal((await request(path, cookie, JSON.stringify({ fill: 'x'.repeat(33000) }), `large-${suffix}`)).status, 413);
  }
  console.log('PASS malformed JSON 400 and oversized JSON 413 on both mutation routes');
  const rollbackBind = await request('/api/registration/bind', reg, { ...bindBody(cards[5]), cardSerials: [cards[5], `Q27-Q${suffix.toUpperCase()}-9999`] }, `rollback-bind-${suffix}`);
  assert.equal(rollbackBind.status, 400);
  const card5List = await tablesDB.listRows<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('cardSerial', cards[5]), Query.limit(1)],
  });
  assert.equal(card5List.rows[0]?.status, 'GENERATED');
  const rollbackVote = await request('/api/vote', cookies.get('ADMIN')!, voteBody(cards[4], crypto.randomUUID()), `rollback-vote-${suffix}`);
  assert.equal(rollbackVote.status, 404);
  const stub4List = await tablesDB.listRows<TicketStubRow>({
    databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    queries: [Query.equal('stubSerial', `${cards[4]}-S${award.slotNumber}`), Query.limit(1)],
  });
  assert.equal(stub4List.rows[0]?.status, 'ACTIVATED');
  const idempCount = await tablesDB.listRows<IdempotencyLogRow>({
    databaseId,
    tableId: CORE_TABLES.IDEMPOTENCY_LOGS,
    queries: [Query.equal('idempotencyKey', `rollback-vote-${suffix}`), Query.limit(1)],
  });
  assert.equal(idempCount.total, 0);
  console.log('PASS missing-card registration and unknown-booth vote preserve inventory; failed vote creates no receipt');
  assert.equal((await request('/api/vote', exhibitor, voteBody(cards[4], booth2.$id), `tenant-${suffix}`)).status, 403);
  const publicResult = await request('/api/cards/validate', '', { code: voted });
  assert.equal(publicResult.status, 200);
  const publicText = JSON.stringify(publicResult.data);
  assert(!publicText.includes('Private Buyer') && !publicText.includes('Private Affiliation') && !publicText.includes('private-contact') && !publicText.includes(booth.code));
  assert.equal(publicResult.data.demographics, null);
  assert.equal((await request('/api/cards/validate', '', { code: voteBody(voted).qrPayload })).status, 200);
  assert.equal((await request('/api/cards/validate', '', { code: `${voted}-S${award.slotNumber}.INVALID0` })).status, 400);
  console.log('PASS public serial has no buyer, contact, affiliation or destination disclosure; tenant mismatch denied');
  for (const role of ['ADMIN', 'PRODUCTION', 'REGISTRATION', 'EXHIBITOR'] as Role[]) {
    const cookie = cookies.get(role)!;
    const expected: Array<[string, number]> = [['/api/admin/stats', role === 'ADMIN' ? 200 : 403], ['/api/production/files', role === 'ADMIN' || role === 'PRODUCTION' ? 200 : 403]];
    for (const [path, status] of expected) {
      const result = await request(path, cookie);
      assert.equal(result.status, status, `${role} ${path}: ${JSON.stringify(result.data)}`);
    }
    if (role !== 'ADMIN' && role !== 'REGISTRATION') assert.equal((await request('/api/registration/bind', cookie, bindBody(cards[5]), `role-reg-${suffix}`)).status, 403);
    if (role !== 'ADMIN' && role !== 'EXHIBITOR') assert.equal((await request('/api/vote', cookie, voteBody(cards[4]), `role-vote-${suffix}`)).status, 403);
  }
  console.log('PASS four-role admin/production matrix and wrong-role registration/vote negatives');
  const admin = cookies.get('ADMIN')!;
  const programCode = `Q${suffix}`.toUpperCase();
  assert.equal((await request('/api/admin/programs', admin, { code: programCode, name: `Isolated QA Program ${suffix}`, order: 999 })).status, 200);
  const programList = await tablesDB.listRows<AcademicProgramRow>({
    databaseId,
    tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
    queries: [Query.equal('code', programCode), Query.limit(1)],
  });
  const program = programList.rows[0];
  assert(program, 'Created academic program must exist');
  assert.equal((await request('/api/admin/programs', admin, { id: program.$id, name: `Isolated QA Program Updated ${suffix}`, isActive: false }, undefined, 'PATCH')).status, 200);
  const updatedProgram = await tablesDB.getRow<AcademicProgramRow>({
    databaseId,
    tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
    rowId: program.$id,
  });
  assert.equal(updatedProgram.isActive, false);
  assert.equal((await request('/api/admin/audit-logs?page=invalid', admin)).status, 400);
  assert.equal((await request('/api/admin/audit-logs?actorRole=UNKNOWN', admin)).status, 400);
  assert.equal((await request('/api/admin/audit-logs?unexpected=field', admin)).status, 400);
  assert.equal((await request('/api/admin/audit-logs', admin)).status, 200);
  assert.equal((await request('/api/admin/export?type=invalid', admin)).status, 400);
  for (const type of ['standings', 'votes', 'registrations']) {
    const response = await fetch(`${base}/api/admin/export?type=${type}`, { headers: { cookie: admin } });
    assert.equal(response.status, 200);
    assert(response.headers.get('content-type')?.includes('text/csv'));
    assert((await response.text()).length > 50);
  }
  const calibration = await fetch(`${base}/api/production/calibration`, { headers: { cookie: cookies.get('PRODUCTION')! } });
  assert.equal(calibration.status, 200);
  assert(calibration.headers.get('content-type')?.includes('application/pdf'));
  assert.equal(Buffer.from(await calibration.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  const boundCardList = await tablesDB.listRows<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('cardSerial', voted), Query.limit(1)],
  });
  const boundCard = boundCardList.rows[0];
  assert(boundCard, 'Bound card must exist');
  assert.equal((await request('/api/admin/cards', admin, { cardId: boundCard.$id, action: 'VOID' }, undefined, 'PATCH')).status, 200);
  assert.equal((await request('/api/admin/cards', admin, { cardId: boundCard.$id, action: 'RESTORE' }, undefined, 'PATCH')).status, 200);
  const votedStubList = await tablesDB.listRows<TicketStubRow>({
    databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    queries: [Query.equal('stubSerial', `${voted}-S${award.slotNumber}`), Query.limit(1)],
  });
  assert.equal(votedStubList.rows[0]?.status, 'REDEEMED');
  const reloadedBoundCard = await tablesDB.getRow<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    rowId: boundCard.$id,
  });
  assert.equal(reloadedBoundCard.status, 'ACTIVATED');
  const untouchedList = await tablesDB.listRows<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.equal('cardSerial', cards[6]), Query.limit(1)],
  });
  const untouched = untouchedList.rows[0];
  assert(untouched, 'Untouched card must exist');
  assert.equal((await request('/api/admin/cards', admin, { cardId: untouched.$id, action: 'RESTORE' }, undefined, 'PATCH')).status, 200);
  const reloadedUntouched = await tablesDB.getRow<BingoCardRow>({
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    rowId: untouched.$id,
  });
  assert.equal(reloadedUntouched.status, 'GENERATED');
  const malformedRoutes: Array<[string, string, string, number]> = [
    ['/api/admin/programs', admin, 'POST', 2048], ['/api/admin/programs', admin, 'PATCH', 2048],
    ['/api/admin/config', admin, 'POST', 32 * 1024], ['/api/admin/booths', admin, 'POST', 3 * 1024 * 1024],
    ['/api/admin/cards', admin, 'PATCH', 2048], ['/api/production/generate', cookies.get('PRODUCTION')!, 'POST', 2048],
    ['/api/exhibitor/members', exhibitor, 'POST', 2048], ['/api/exhibitor/booth', exhibitor, 'PATCH', 5 * 1024 * 1024],
  ];
  for (const [path, cookie, method, limit] of malformedRoutes) {
    assert.equal((await request(path, cookie, '{broken', undefined, method)).status, 400, `${method} ${path} malformed`);
    assert.equal((await request(path, cookie, JSON.stringify({ fill: 'x'.repeat(limit + 1) }), undefined, method)).status, 413, `${method} ${path} oversized`);
  }
  console.log('PASS program create/update, audit query400, all CSV exports, calibration PDF, VOID/RESTORE redeemed preservation and nonVOID no-op; eight mutation entrypoints400/413');
  const configList = await tablesDB.listRows<EventConfigRow>({
    databaseId,
    tableId: CORE_TABLES.EVENT_CONFIG,
    queries: [Query.limit(1)],
  });
  const config = configList.rows[0];
  assert(config, 'EventConfig must exist');
  let pendingVote: ReturnType<typeof request> | undefined;
  let pendingBind: ReturnType<typeof request> | undefined;
  try {
    await tablesDB.updateRow({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: config.$id,
      data: { isVotingOpen: false, isRegistrationOpen: false },
    });
    pendingVote = request('/api/vote', exhibitor, voteBody(cards[4]), `freeze-vote-${suffix}`);
    pendingBind = request('/api/registration/bind', reg, bindBody(cards[5]), `freeze-bind-${suffix}`);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal((await pendingVote).data.error, 'VOTING_IS_CLOSED');
    assert.equal((await pendingBind).status, 403);
    const boothClosed = await request('/api/booths', exhibitor);
    assert.equal(boothClosed.status, 200);
    assert.equal(boothClosed.data.isVotingOpen, false);
    assert.equal((await request('/api/vote', exhibitor, voteBody(voted), voteKey)).status, 200);
    assert.deepEqual((await request('/api/registration/bind', reg, bindBody(active), regKey)).data, replayReg.data);
    const voteCount2 = await tablesDB.listRows<VoteRow>({
      databaseId,
      tableId: CORE_TABLES.VOTES,
      queries: [Query.equal('boothId', booth.$id), Query.limit(1)],
    });
    assert.equal(voteCount2.total, 2);
    const card5After = await tablesDB.listRows<BingoCardRow>({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [Query.equal('cardSerial', cards[5]), Query.limit(1)],
    });
    assert.equal(card5After.rows[0]?.status, 'GENERATED');
    console.log('PASS closure locks block pending new mutations; cached vote and registration replays remain 200; unchanged counts');
  } finally {
    await tablesDB.updateRow({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: config.$id,
      data: { isVotingOpen: config.isVotingOpen, isRegistrationOpen: config.isRegistrationOpen },
    });
  }
  await tablesDB.updateRow({
    databaseId,
    tableId: CORE_TABLES.USERS,
    rowId: users.get('EXHIBITOR')!,
    data: { boothId: booth2.$id },
  });
  assert.equal((await request('/api/vote', exhibitor, voteBody(cards[4]), `stale-${suffix}`)).status, 401);
  await tablesDB.updateRow({
    databaseId,
    tableId: CORE_TABLES.USERS,
    rowId: users.get('REGISTRATION')!,
    data: { passwordHash: await bcrypt.hash(crypto.randomUUID(), 10) },
  });
  assert.equal((await request('/api/registration/bind', reg, bindBody(cards[6]), `stale-reg-${suffix}`)).status, 403);
  console.log('PASS booth reassignment and password change invalidate actual prior login cookies');
  console.log('Fixture prefix retained:', suffix);
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'QA failure'); process.exitCode = 1; });
