import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { ID, Query } from 'node-appwrite';
import {
  CardStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  StubStatus,
  type AwardRow,
  type BoothRow,
  type EventConfigRow,
  type UserRow,
} from '../src/lib/db/tablesdb';
import { signSession } from '../src/lib/auth/session';
import {
  encodeStubPayload,
  generateStubSignature,
  generateStubVerificationCode,
  getVerifiedHmacSecret,
} from '../src/lib/crypto/stub-tokens';

const UNBOUND_CARDS_COUNT = 120;
const ACTIVATED_CARDS_COUNT = 400; // 400 cards x 6 stubs = 2,400 voteable stubs

async function main() {
  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const hmacSecret = getVerifiedHmacSecret();

  console.log('Reading users, booths, awards, and event config from Appwrite TablesDB...');

  const [users, booths, awards, configList] = await Promise.all([
    listAllRows<UserRow>(CORE_TABLES.USERS),
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.equal('isActive', true)]),
    tablesDB.listRows<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      queries: [Query.limit(1)],
    }),
  ]);

  const eventConfig = configList.rows[0] ?? null;
  if (!eventConfig?.isVotingOpen) {
    console.warn('WARNING: EventConfig.isVotingOpen is FALSE. POST /api/vote will return 403 VOTING_IS_CLOSED until voting is opened.');
  }
  if (!eventConfig?.isRegistrationOpen) {
    console.warn('WARNING: EventConfig.isRegistrationOpen is FALSE. POST /api/registration/bind will return 403 until registration is opened.');
  }

  const adminUser = users.find((u) => u.role === 'ADMIN');
  if (!adminUser) {
    throw new Error('No ADMIN user found in CORE_TABLES.USERS. Run tablesdb:seed first.');
  }

  const prodUser = users.find((u) => u.role === 'PRODUCTION') ?? adminUser;
  const regUser = users.find((u) => u.role === 'REGISTRATION') ?? adminUser;

  const makeCookie = (u: UserRow) =>
    `itech2027_session=${signSession({
      userId: u.$id,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      boothId: u.boothId ?? null,
      accountVersion: u.$updatedAt,
    })}`;

  const adminCookie = makeCookie(adminUser);
  const prodCookie = makeCookie(prodUser);
  const regCookie = makeCookie(regUser);

  const boothMap = new Map(booths.map((b) => [b.$id, b]));
  const exhibitorAccounts = users
    .filter((u) => u.role === 'EXHIBITOR' && u.boothId && boothMap.has(u.boothId))
    .map((u) => ({
      cookie: makeCookie(u),
      boothId: u.boothId as string,
      boothCode: boothMap.get(u.boothId as string)?.code ?? 'BOOTH',
    }));

  // If no exhibitor accounts exist, fall back to ADMIN cookie across available booths
  const scanners =
    exhibitorAccounts.length > 0
      ? exhibitorAccounts
      : booths.map((b) => ({
          cookie: adminCookie,
          boothId: b.$id,
          boothCode: b.code,
        }));

  if (scanners.length === 0) {
    throw new Error('No booths found in CORE_TABLES.BOOTHS. Run tablesdb:seed first.');
  }

  const activeSlots = awards.length > 0 ? awards : [1, 2, 3, 4, 5, 6].map((slotNumber) => ({ $id: null, slotNumber }));
  const runTag = `T${Date.now().toString(36).toUpperCase().slice(-4)}`;

  console.log(`Seeding ${UNBOUND_CARDS_COUNT} unbound cards (tag ${runTag}) for registration VUs...`);
  const unboundCardSerials: string[] = [];

  for (let i = 1; i <= UNBOUND_CARDS_COUNT; i++) {
    const seq = String(i).padStart(4, '0');
    const cardSerial = `STRESS-${runTag}-${seq}`;
    const cardId = ID.unique();

    await tablesDB.createRow({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      rowId: cardId,
      data: {
        cardSerial,
        masterQrHash: encodeStubPayload(`${cardSerial}-S1`, 1, hmacSecret),
        transactionId: null,
        status: CardStatus.GENERATED,
        pdfBatchId: null,
        activatedAt: null,
      },
    });

    await Promise.all(
      activeSlots.map((award) => {
        const stubSerial = `${cardSerial}-S${award.slotNumber}`;
        return tablesDB.createRow({
          databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          rowId: ID.unique(),
          data: {
            bingoCardId: cardId,
            cardSerial,
            slotNumber: award.slotNumber,
            awardId: award.$id ?? null,
            stubSerial,
            signatureHash: generateStubSignature(stubSerial, award.slotNumber, hmacSecret),
            status: StubStatus.INACTIVE,
          },
        });
      })
    );

    unboundCardSerials.push(cardSerial);
  }

  console.log(`Seeding ${ACTIVATED_CARDS_COUNT} activated cards (${ACTIVATED_CARDS_COUNT * activeSlots.length} stubs) for 200 booth scanners...`);
  const votePayloads: Array<{ qrPayload: string; manualCode: string; stubSerial: string }> = [];

  for (let i = 1; i <= ACTIVATED_CARDS_COUNT; i++) {
    const seq = String(UNBOUND_CARDS_COUNT + i).padStart(4, '0');
    const cardSerial = `STRESS-${runTag}-${seq}`;
    const cardId = ID.unique();

    await tablesDB.createRow({
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      rowId: cardId,
      data: {
        cardSerial,
        masterQrHash: encodeStubPayload(`${cardSerial}-S1`, 1, hmacSecret),
        transactionId: null,
        status: CardStatus.ACTIVATED,
        pdfBatchId: null,
        activatedAt: new Date().toISOString(),
      },
    });

    await Promise.all(
      activeSlots.map(async (award) => {
        const stubSerial = `${cardSerial}-S${award.slotNumber}`;
        await tablesDB.createRow({
          databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          rowId: ID.unique(),
          data: {
            bingoCardId: cardId,
            cardSerial,
            slotNumber: award.slotNumber,
            awardId: award.$id ?? null,
            stubSerial,
            signatureHash: generateStubSignature(stubSerial, award.slotNumber, hmacSecret),
            status: StubStatus.ACTIVATED,
          },
        });

        const qrPayload = encodeStubPayload(stubSerial, award.slotNumber, hmacSecret);
        const pin = generateStubVerificationCode(stubSerial, award.slotNumber, hmacSecret);
        votePayloads.push({
          qrPayload,
          manualCode: `${stubSerial}.${pin}`,
          stubSerial,
        });
      })
    );
  }

  const outPath = path.join(process.cwd(), 'scripts', 'stress-test-data.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        runTag,
        cookies: {
          admin: adminCookie,
          production: prodCookie,
          registration: regCookie,
        },
        scanners,
        unboundCardSerials,
        votePayloads,
      },
      null,
      2
    )
  );

  console.log(`Stress test data written to ${outPath}`);
  console.log(`  Scanners available: ${scanners.length}`);
  console.log(`  Unbound cards: ${unboundCardSerials.length}`);
  console.log(`  Voteable stubs: ${votePayloads.length}`);
}

main().catch((err) => {
  console.error('Failed to prepare stress test data:', err);
  process.exit(1);
});
