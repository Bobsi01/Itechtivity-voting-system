import { createHash } from 'node:crypto';
import {
  AppwriteException,
  Client,
  Models,
  Query,
  TablesDB,
} from 'node-appwrite';
import type { PaymentMethod } from '@/lib/registration/payment';

export const CORE_DATABASE_ID =
  process.env.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';

export const REALTIME_DATABASE_ID =
  process.env.APPWRITE_DATABASE_ID || 'itech2027-db';

export const MAX_BATCH_CARDS = 140;

export const CORE_TABLES = {
  EVENT_CONFIG: 'event_config',
  ACADEMIC_PROGRAMS: 'academic_programs',
  AWARDS: 'awards',
  BOOTHS: 'booths',
  USERS: 'users',
  REGISTRATION_TRANSACTIONS: 'registration_transactions',
  BINGO_CARDS: 'bingo_cards',
  CARD_ACTIVATIONS: 'card_activations',
  TICKET_STUBS: 'ticket_stubs',
  VOTES: 'votes',
  IDEMPOTENCY_LOGS: 'idempotency_logs',
  PDF_BATCHES: 'pdf_batches',
  AUDIT_LOGS: 'audit_logs',
  BOOTH_AWARD_TALLIES: 'booth_award_tallies',
  DEMOGRAPHIC_STATS: 'demographic_stats',
  SEQUENCE_COUNTERS: 'sequence_counters',
} as const;

export const REALTIME_TABLES = {
  VOTES: 'votes',
  PDF_BATCHES: 'pdf_batches',
  SYSTEM_EVENTS: 'system_events',
  LEADERBOARD_CACHE: 'leaderboard_cache',
} as const;

export const Role = {
  ADMIN: 'ADMIN',
  PRODUCTION: 'PRODUCTION',
  REGISTRATION: 'REGISTRATION',
  EXHIBITOR: 'EXHIBITOR',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export const BuyerType = {
  CSD_STUDENT: 'CSD_STUDENT',
  NON_CSD_STUDENT: 'NON_CSD_STUDENT',
  VISITOR: 'VISITOR',
  ALUMNI: 'ALUMNI',
} as const;
export type BuyerType = (typeof BuyerType)[keyof typeof BuyerType];

export const CardStatus = {
  GENERATED: 'GENERATED',
  ACTIVATED: 'ACTIVATED',
  VOID: 'VOID',
} as const;
export type CardStatus = (typeof CardStatus)[keyof typeof CardStatus];

export const StubStatus = {
  INACTIVE: 'INACTIVE',
  ACTIVATED: 'ACTIVATED',
  REDEEMED: 'REDEEMED',
  VOID: 'VOID',
} as const;
export type StubStatus = (typeof StubStatus)[keyof typeof StubStatus];

export const BatchStatus = {
  PENDING: 'PENDING',
  GENERATING: 'GENERATING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type BatchStatus = (typeof BatchStatus)[keyof typeof BatchStatus];

export interface EventConfigRow extends Models.Row {
  eventName: string;
  isAwardsLocked: boolean;
  maxAwards: number;
  isVotingOpen: boolean;
  isRegistrationOpen: boolean;
  keepWarmEnabled: boolean;
  keepWarmActiveSpec: string;
  keepWarmIdleSpec: string;
  keepWarmExpiresAt: string | null;
  keepWarmLastPingAt: string | null;
  keepWarmLastLatencyMs: number | null;
}

export interface AcademicProgramRow extends Models.Row {
  code: string;
  name: string;
  isActive: boolean;
  order: number;
}

export interface AwardRow extends Models.Row {
  slotNumber: number;
  title: string;
  description: string | null;
  isActive: boolean;
}

export interface BoothRow extends Models.Row {
  code: string;
  projectTitle: string;
  description: string | null;
  websiteUrl: string | null;
  coverUrl: string | null;
  mapSlot: string | null;
  capstoneCategory: string;
  programCode: string | null;
  teamMembers: string | null;
  tableNumber: string | null;
  logoUrl: string | null;
}

export interface UserRow extends Models.Row {
  email: string;
  passwordHash: string;
  fullName: string;
  role: Role;
  boothId: string | null;
}

export interface RegistrationTransactionRow extends Models.Row {
  processedByUserId: string;
  buyerType: BuyerType;
  buyerName: string;
  studentNumber: string | null;
  program: string | null;
  yearAndSection: string | null;
  affiliation: string | null;
  contactInfo: string | null;
  quantityBought: number;
  cardSerialsText: string | null;
  /** Null on sales made before payments were stored. */
  paymentMethod: PaymentMethod | null;
  /** Whole pesos. */
  amountPaid: number | null;
}

export interface BingoCardRow extends Models.Row {
  cardSerial: string;
  masterQrHash: string;
  transactionId: string | null;
  status: CardStatus;
  pdfBatchId: string | null;
  activatedAt: string | null;
  /** Whole pesos given back for this voided card. Missing until the column is set up. */
  refundedAmount?: number | null;
}

export interface CardActivationRow extends Models.Row {
  bingoCardId: string;
  transactionId: string;
}

export interface TicketStubRow extends Models.Row {
  bingoCardId: string;
  cardSerial: string | null;
  slotNumber: number;
  awardId: string | null;
  stubSerial: string;
  signatureHash: string;
  status: StubStatus;
}

export interface VoteRow extends Models.Row {
  ticketStubId: string;
  boothId: string;
  awardId: string;
  scannedByUserId: string;
  stubSerial: string | null;
  cardSerial: string | null;
  awardTitle: string | null;
  scannedAt: string | null;
}

export interface IdempotencyLogRow extends Models.Row {
  idempotencyKey: string;
  responseStatus: number;
  responseBody: string;
}

export interface PdfBatchRow extends Models.Row {
  batchNumber: number;
  fileId: string | null;
  fileName: string;
  fileSize: number | null;
  totalCards: number;
  totalSheets: number;
  status: BatchStatus;
}

export interface AuditLogRow extends Models.Row {
  userId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  resource: string;
  summary: string | null;
  details: string | null;
  ipAddress: string | null;
}

export interface BoothAwardTallyRow extends Models.Row {
  boothId: string;
  awardId: string;
  voteCount: number;
}

export interface DemographicStatRow extends Models.Row {
  buyerType: BuyerType;
  transactionCount: number;
  cardsSold: number;
}

export interface SequenceCounterRow extends Models.Row {
  value: number;
}

export interface TablesDbTransactionContext {
  transactionId: string;
  tablesDB: TablesDB;
  databaseId: string;
}

export interface RunTransactionOptions {
  ttl?: number;
  maxRetries?: number;
  databaseId?: string;
}

let coreClientInstance: Client | null = null;
let coreTablesDbInstance: TablesDB | null = null;

/**
 * Returns the singleton Appwrite TablesDB client configured with server API credentials.
 */
export function getTablesDB(): TablesDB {

  if (!coreTablesDbInstance) {
    const endpoint = process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
    const projectId = process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027';
    const apiKey = process.env.APPWRITE_API_KEY || '';

    coreClientInstance = new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setKey(apiKey);

    coreTablesDbInstance = new TablesDB(coreClientInstance);
  }

  return coreTablesDbInstance;
}

export function getCoreDatabaseId(): string {

  return process.env.APPWRITE_CORE_DATABASE_ID || CORE_DATABASE_ID;
}

/**
 * Derives a deterministic 36-character lowercase hex row ID for booth_award_tallies,
 * satisfying Appwrite's 36-character UID limit.
 */
export function deriveTallyRowId(boothId: string, awardId: string): string {

  return createHash('sha256').update(`${boothId}:${awardId}`).digest('hex').slice(0, 36);
}

export function isTransactionConflictError(error: unknown): boolean {

  if (error instanceof AppwriteException) {
    return error.code === 409 && error.type === 'transaction_conflict';
  }

  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown; type?: unknown };
    return record.code === 409 && record.type === 'transaction_conflict';
  }

  return false;
}

export function isUniqueViolationError(error: unknown): boolean {

  if (error instanceof AppwriteException) {
    return error.code === 409 && error.type === 'row_unique_constraint_violation';
  }

  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown; type?: unknown };
    return record.code === 409 && record.type === 'row_unique_constraint_violation';
  }

  return false;
}

export function isNotFoundError(error: unknown): boolean {

  if (error instanceof AppwriteException) {
    return error.code === 404;
  }

  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown };
    return record.code === 404;
  }

  return false;
}

function delay(ms: number): Promise<void> {

  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Executes an atomic Appwrite TablesDB OCC interactive transaction with automatic
 * rollback on error and bounded retry on 409 transaction_conflict.
 */
export async function runTablesDbTransaction<T>(
  work: (context: TablesDbTransactionContext) => Promise<T>,
  options: RunTransactionOptions = {}
): Promise<T> {

  const tablesDB = getTablesDB();
  const databaseId = options.databaseId || getCoreDatabaseId();
  const maxRetries = options.maxRetries ?? 3;
  const ttl = options.ttl ?? 60;

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const transaction = await tablesDB.createTransaction({ ttl });

    try {
      const result = await work({
        transactionId: transaction.$id,
        tablesDB,
        databaseId,
      });

      await tablesDB.updateTransaction({
        transactionId: transaction.$id,
        commit: true,
      });

      return result;
    } catch (error) {
      lastError = error;

      // Best-effort rollback so staged writes do not linger until TTL expiry
      try {
        await tablesDB.updateTransaction({
          transactionId: transaction.$id,
          rollback: true,
        });
      } catch (rollbackError) {
        console.warn('[TablesDB Transaction Rollback Warning]:', rollbackError);
      }

      if (isTransactionConflictError(error) && attempt < maxRetries) {
        const backoffMs = 25 * (attempt + 1) + Math.floor(Math.random() * 25);
        await delay(backoffMs);
        continue;
      }

      throw error;
    }
  }

  throw lastError;
}

export const MAX_TRANSACTION_OPERATIONS = 1000;

export type StagedOperation =
  | { action: 'create'; tableId: string; rowId: string; data: Record<string, unknown> }
  | { action: 'update'; tableId: string; rowId: string; data: Record<string, unknown> }
  | { action: 'increment'; tableId: string; rowId: string; data: { column: string; value: number } }
  | { action: 'decrement'; tableId: string; rowId: string; data: { column: string; value: number; min: number } }
  | { action: 'bulkCreate'; tableId: string; data: Array<Record<string, unknown>> }
  | { action: 'bulkUpdate'; tableId: string; data: { queries: string[]; data: Record<string, unknown> } };

// A bulkUpdate's row count depends on its queries, so it counts as one here; callers that
// bulk-update by an ID list bound that list themselves (registration binds cap their card count).
function countStagedRows(operation: StagedOperation): number {

  return operation.action === 'bulkCreate' ? operation.data.length : 1;
}

/**
 * Stages every write of a state change in one request instead of one request per row.
 * The commit stays atomic: a duplicate row ID anywhere in the batch fails the whole commit
 * (verified by scripts/probe-perf-capabilities.ts), so deterministic-ID backstops still hold.
 */
export async function stageOperations(
  tx: TablesDbTransactionContext,
  operations: StagedOperation[]
): Promise<void> {

  const stagedRows = operations.reduce((sum, operation) => sum + countStagedRows(operation), 0);
  if (stagedRows > MAX_TRANSACTION_OPERATIONS) {
    throw new Error(`TRANSACTION_TOO_LARGE: ${stagedRows} staged rows exceed ${MAX_TRANSACTION_OPERATIONS}`);
  }

  await tx.tablesDB.createOperations({
    transactionId: tx.transactionId,
    operations: operations.map((operation) => ({ ...operation, databaseId: tx.databaseId })),
  });
}

/**
 * A vote, void or restore creates this row along with its stub write. Two writers that read the
 * same stub version ask for the same row ID, so only one commits even if Appwrite's timestamp
 * check misses a write that was still landing when the other transaction began.
 * Only claim a row that the same transaction really changes: an unchanged row keeps its $updatedAt,
 * and the leftover claim would then refuse every later writer.
 */
export function buildStubClaimOperation(stub: Pick<TicketStubRow, '$id' | '$updatedAt'>): StagedOperation {

  return buildRowClaimOperation('stub-claim', stub);
}

/** The same guard for an account, between removing it and the booth form moving it to another booth. */
export function buildUserClaimOperation(user: Pick<UserRow, '$id' | '$updatedAt'>): StagedOperation {

  return buildRowClaimOperation('user-claim', user);
}

/** The same guard for a voided card, between refunding it and restoring it. */
export function buildCardClaimOperation(card: Pick<BingoCardRow, '$id' | '$updatedAt'>): StagedOperation {

  return buildRowClaimOperation('card-claim', card);
}

function buildRowClaimOperation(scope: string, row: { $id: string; $updatedAt: string }): StagedOperation {

  const rowId = createHash('sha256').update(`${scope}:${row.$id}:${row.$updatedAt}`).digest('hex').slice(0, 36);

  return {
    action: 'create',
    tableId: CORE_TABLES.IDEMPOTENCY_LOGS,
    rowId,
    data: { idempotencyKey: `${scope}:${rowId}`, responseStatus: 200, responseBody: '{}' },
  };
}

/**
 * Reads the event configuration singleton, falling back to the first row for
 * databases seeded before the deterministic 'singleton' ID existed.
 * Never cache this on a mutation path: votes and binds must see a freeze at once.
 */
export async function readEventConfigRow(
  tablesDB: TablesDB,
  databaseId: string
): Promise<EventConfigRow | null> {

  try {
    return await tablesDB.getRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: 'singleton',
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }

    const list = await tablesDB.listRows<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      queries: [Query.limit(1)],
      total: false,
    });

    return list.rows[0] ?? null;
  }
}

// Raise only after scripts/probe-tablesdb-capabilities.ts confirms the cloud accepts a larger limit.
export const LIST_PAGE_SIZE = 100;

/**
 * Fetches all rows matching the provided queries using cursor pagination
 * to bypass the default 25-row TablesDB list limit. Totals are skipped because
 * callers only need the rows, and counting runs an extra query per page.
 */
export async function listAllRows<T extends Models.Row>(
  tableId: string,
  queries: string[] = [],
  databaseId: string = getCoreDatabaseId()
): Promise<T[]> {

  const tablesDB = getTablesDB();
  const pageSize = LIST_PAGE_SIZE;
  const collected: T[] = [];
  let cursorAfter: string | null = null;

  while (true) {
    const pageQueries: string[] = [
      ...queries,
      Query.limit(pageSize),
      ...(cursorAfter ? [Query.cursorAfter(cursorAfter)] : []),
    ];

    const page: Models.RowList<T> = await tablesDB.listRows<T>({
      total: false,
      databaseId,
      tableId,
      queries: pageQueries,
    });

    collected.push(...page.rows);

    if (page.rows.length < pageSize) {
      break;
    }

    cursorAfter = page.rows[page.rows.length - 1].$id;
  }

  return collected;
}
