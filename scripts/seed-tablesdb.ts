import bcrypt from 'bcryptjs';
import { ID, Query } from 'node-appwrite';
import {
  BuyerType,
  CORE_TABLES,
  Role,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  type AcademicProgramRow,
  type AwardRow,
  type BoothRow,
  type DemographicStatRow,
  type EventConfigRow,
  type SequenceCounterRow,
  type UserRow,
} from '../src/lib/db/tablesdb';
import { ensureCoreTablesDbSchema, prepareWriteTarget } from './setup-tablesdb';

async function seedEventConfig(): Promise<void> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const rowId = 'singleton';

  try {
    await tablesDB.getRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId,
    });
    console.log('[Seed] EventConfig singleton already exists.');
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }

    await tablesDB.createRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId,
      data: {
        eventName: 'Itechtivity 2027',
        isAwardsLocked: false,
        maxAwards: 6,
        isVotingOpen: true,
        isRegistrationOpen: true,
        keepWarmEnabled: false,
        keepWarmActiveSpec: 's-4vcpu-4gb',
        keepWarmIdleSpec: 's-0.5vcpu-512mb',
        keepWarmExpiresAt: null,
        keepWarmLastPingAt: null,
        keepWarmLastLatencyMs: null,
      },
    });
    console.log('[Seed] Created EventConfig singleton.');
  }
}

async function seedAwards(): Promise<void> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const awardsData = [
    { slotNumber: 1, title: "People's Choice", description: 'Voted by attendees as the overall crowd favorite.' },
    { slotNumber: 2, title: 'Dream Team', description: 'Recognizing outstanding team collaboration and synergy.' },
    { slotNumber: 3, title: 'Most Aesthetic Booth', description: 'Excellence in visual design and physical exhibition booth presence.' },
    { slotNumber: 4, title: 'Best Interactive Demonstration', description: 'Most engaging hands-on demonstration and audience experience.' },
    { slotNumber: 5, title: 'Best Software Product', description: 'Exemplary code architecture, UX, and software engineering quality.' },
    { slotNumber: 6, title: 'Best Innovation', description: 'Highest technological novelty and research impact.' },
  ];

  for (const award of awardsData) {
    const existing = await tablesDB.listRows<AwardRow>({
      databaseId,
      tableId: CORE_TABLES.AWARDS,
      queries: [Query.equal('slotNumber', award.slotNumber), Query.limit(1)],
    });

    if (existing.rows.length > 0) {
      await tablesDB.updateRow<AwardRow>({
        databaseId,
        tableId: CORE_TABLES.AWARDS,
        rowId: existing.rows[0].$id,
        data: {
          title: award.title,
          description: award.description,
        },
      });
    } else {
      await tablesDB.createRow<AwardRow>({
        databaseId,
        tableId: CORE_TABLES.AWARDS,
        rowId: ID.unique(),
        data: {
          slotNumber: award.slotNumber,
          title: award.title,
          description: award.description,
          isActive: true,
        },
      });
    }
  }

  console.log('[Seed] Seeded 6 Award Slots.');
}

async function seedAcademicPrograms(): Promise<void> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const defaultPrograms = [
    { code: 'BSCS', name: 'BS in Computer Science', order: 1 },
    { code: 'BSIT', name: 'BS in Information Technology', order: 2 },
    { code: 'BSIS', name: 'BS in Information Systems', order: 3 },
    { code: 'BSEMC', name: 'BS in Entertainment and Multimedia Computing', order: 4 },
  ];

  for (const prog of defaultPrograms) {
    const existing = await tablesDB.listRows<AcademicProgramRow>({
      databaseId,
      tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
      queries: [Query.equal('code', prog.code), Query.limit(1)],
    });

    if (existing.rows.length > 0) {
      await tablesDB.updateRow<AcademicProgramRow>({
        databaseId,
        tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
        rowId: existing.rows[0].$id,
        data: {
          name: prog.name,
          order: prog.order,
          isActive: true,
        },
      });
    } else {
      await tablesDB.createRow<AcademicProgramRow>({
        databaseId,
        tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
        rowId: ID.unique(),
        data: {
          code: prog.code,
          name: prog.name,
          order: prog.order,
          isActive: true,
        },
      });
    }
  }

  console.log('[Seed] Seeded 4 Academic Programs.');
}

async function seedBooths(): Promise<Map<string, string>> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const boothTemplates = [
    { code: 'CS-01', title: 'AgriSense IoT Smart Hydroponics', category: 'IoT & Smart Agriculture' },
    { code: 'CS-02', title: 'JuanCharge EV Charging Network', category: 'Green Tech & Energy' },
    { code: 'CS-03', title: 'GalawGo Neuro-Motor Rehab Game', category: 'HealthTech & Serious Games' },
    { code: 'CS-04', title: 'MarketAid MSME Supply Chain Analytics', category: 'Enterprise & Fintech' },
    { code: 'CS-05', title: 'Luntayod Drone Forest Reforestation', category: 'Environmental Tech' },
    { code: 'CS-06', title: 'AkBike Smart Commuter Tracker', category: 'Urban Mobility' },
    { code: 'CS-07', title: 'MeshGrow Automated Mushroom Farming', category: 'Bio-Computing' },
    { code: 'CS-08', title: 'AquaSense Community Water Purifier', category: 'CleanTech' },
    { code: 'CS-09', title: 'Sentinela Disaster Early Warning Audio AI', category: 'AI & Public Safety' },
    { code: 'CS-10', title: 'SariSari Store Micro-POS Terminal', category: 'Micro-Commerce' },
  ];

  const boothIdByCode = new Map<string, string>();

  for (let i = 1; i <= 52; i += 1) {
    const code = `CS-${i.toString().padStart(2, '0')}`;
    const template = boothTemplates[(i - 1) % boothTemplates.length];
    const projectTitle = i <= 10 ? template.title : `${template.title} Batch ${Math.ceil(i / 10)}`;

    const existing = await tablesDB.listRows<BoothRow>({
      databaseId,
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.equal('code', code), Query.limit(1)],
    });

    if (existing.rows.length > 0) {
      const updated = await tablesDB.updateRow<BoothRow>({
        databaseId,
        tableId: CORE_TABLES.BOOTHS,
        rowId: existing.rows[0].$id,
        data: {
          projectTitle,
          capstoneCategory: template.category,
        },
      });
      boothIdByCode.set(code, updated.$id);
    } else {
      const created = await tablesDB.createRow<BoothRow>({
        databaseId,
        tableId: CORE_TABLES.BOOTHS,
        rowId: ID.unique(),
        data: {
          code,
          projectTitle,
          description: null,
          websiteUrl: null,
          coverUrl: null,
          mapSlot: null,
          capstoneCategory: template.category,
          programCode: null,
          teamMembers: 'CSD Senior Capstone Team',
          tableNumber: `Booth-${i}`,
          logoUrl: null,
        },
      });
      boothIdByCode.set(code, created.$id);
    }
  }

  console.log('[Seed] Seeded 52 Capstone Booths.');
  return boothIdByCode;
}

const MIN_STAFF_PASSWORD_LENGTH = 12;

function readRequiredStaffPassword(variableName: string): string {

  const password = process.env[variableName]?.trim() ?? '';

  // Staff passwords come from the environment so no credential is committed to the repository.
  if (password.length < MIN_STAFF_PASSWORD_LENGTH) {
    throw new Error(
      `Missing or weak ${variableName}: set it to at least ${MIN_STAFF_PASSWORD_LENGTH} characters before seeding.`
    );
  }

  return password;
}

async function seedUsers(boothIdByCode: Map<string, string>): Promise<void> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const shouldResetPasswords = process.env.SEED_RESET_PASSWORDS === 'true';

  const passwordAdmin = await bcrypt.hash(readRequiredStaffPassword('STAFF_ADMIN_PASSWORD'), 10);
  const passwordProd = await bcrypt.hash(readRequiredStaffPassword('STAFF_PRODUCTION_PASSWORD'), 10);
  const passwordReg = await bcrypt.hash(readRequiredStaffPassword('STAFF_REGISTRATION_PASSWORD'), 10);
  const passwordBooth = await bcrypt.hash(readRequiredStaffPassword('STAFF_EXHIBITOR_PASSWORD'), 10);

  const users: Array<{
    email: string;
    fullName: string;
    passwordHash: string;
    role: Role;
    boothId: string | null;
  }> = [
    {
      email: 'admin@itech2027.edu',
      fullName: 'System Administrator',
      passwordHash: passwordAdmin,
      role: Role.ADMIN,
      boothId: null,
    },
    {
      email: 'prod@itech2027.edu',
      fullName: 'Production Printing Officer',
      passwordHash: passwordProd,
      role: Role.PRODUCTION,
      boothId: null,
    },
    {
      email: 'reg.desk1@itech2027.edu',
      fullName: 'Registration Desk Officer 1',
      passwordHash: passwordReg,
      role: Role.REGISTRATION,
      boothId: null,
    },
    {
      email: 'booth.cs01@itech2027.edu',
      fullName: 'AgriSense Booth Lead',
      passwordHash: passwordBooth,
      role: Role.EXHIBITOR,
      boothId: boothIdByCode.get('CS-01') ?? null,
    },
    {
      email: 'booth.cs02@itech2027.edu',
      fullName: 'JuanCharge Booth Lead',
      passwordHash: passwordBooth,
      role: Role.EXHIBITOR,
      boothId: boothIdByCode.get('CS-02') ?? null,
    },
  ];

  for (const user of users) {
    const existing = await tablesDB.listRows<UserRow>({
      databaseId,
      tableId: CORE_TABLES.USERS,
      queries: [Query.equal('email', user.email), Query.limit(1)],
    });

    if (existing.rows.length > 0) {
      // Re-seeding must never silently replace a live account's password; resets are opt-in.
      await tablesDB.updateRow<UserRow>({
        databaseId,
        tableId: CORE_TABLES.USERS,
        rowId: existing.rows[0].$id,
        data: {
          ...(shouldResetPasswords ? { passwordHash: user.passwordHash } : {}),
          role: user.role,
          boothId: user.boothId,
        },
      });
    } else {
      await tablesDB.createRow<UserRow>({
        databaseId,
        tableId: CORE_TABLES.USERS,
        rowId: ID.unique(),
        data: user,
      });
    }
  }

  console.log(
    shouldResetPasswords
      ? '[Seed] Seeded User Accounts for all roles (existing passwords reset).'
      : '[Seed] Seeded User Accounts for all roles (existing passwords kept).'
  );
}

async function seedSequenceCounters(): Promise<void> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const rowId = 'pdf_batch_number';

  try {
    await tablesDB.getRow<SequenceCounterRow>({
      databaseId,
      tableId: CORE_TABLES.SEQUENCE_COUNTERS,
      rowId,
    });
    console.log("[Seed] SequenceCounter 'pdf_batch_number' already exists.");
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }

    await tablesDB.createRow<SequenceCounterRow>({
      databaseId,
      tableId: CORE_TABLES.SEQUENCE_COUNTERS,
      rowId,
      data: { value: 0 },
    });
    console.log("[Seed] Created SequenceCounter 'pdf_batch_number' = 0.");
  }
}

async function seedDemographicStats(): Promise<void> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const buyerTypes: BuyerType[] = [
    BuyerType.CSD_STUDENT,
    BuyerType.NON_CSD_STUDENT,
    BuyerType.VISITOR,
    BuyerType.ALUMNI,
  ];

  for (const buyerType of buyerTypes) {
    try {
      await tablesDB.getRow<DemographicStatRow>({
        databaseId,
        tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
        rowId: buyerType,
      });
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }

      await tablesDB.createRow<DemographicStatRow>({
        databaseId,
        tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
        rowId: buyerType,
        data: {
          buyerType,
          transactionCount: 0,
          cardsSold: 0,
        },
      });
    }
  }

  console.log('[Seed] Verified 4 DemographicStat rows.');
}

async function main(): Promise<void> {

  prepareWriteTarget();
  console.log('[Seed] Starting Itechtivity 2027 TablesDB provisioning & seeding...');

  await ensureCoreTablesDbSchema();
  await seedEventConfig();
  await seedAwards();
  await seedAcademicPrograms();
  const boothIdByCode = await seedBooths();
  await seedUsers(boothIdByCode);
  await seedSequenceCounters();
  await seedDemographicStats();

  console.log('[Seed] TablesDB seeding completed successfully.');
}

main().catch((error) => {
  console.error('[Seed] Fatal error:', error);
  process.exit(1);
});
