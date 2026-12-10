import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  isTransactionConflictError,
  isUniqueViolationError,
  type IdempotencyLogRow,
  type TablesDbTransactionContext,
} from '@/lib/db/tablesdb';

const IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9:._-]{8,128}$/;

const CachedEnvelopeSchema = z.object({
  version: z.literal(1),
  requestFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  body: z.unknown(),
}).strict();

export class IdempotencyConflictError extends Error {
  constructor() {

    super('IDEMPOTENCY_KEY_CONFLICT');
    this.name = 'IdempotencyConflictError';
  }
}

export function validateIdempotencyKey(rawKey: string | null | undefined): string | null {

  if (!rawKey) {
    return null;
  }

  const trimmed = rawKey.trim();
  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    return null;
  }

  return trimmed;
}

export function buildScopedIdempotencyKey(scopePrefix: string, rawKey: string): string {

  return `${scopePrefix}:${rawKey}`;
}

/**
 * Derives a deterministic 36-character lowercase hex row ID from the scoped key,
 * satisfying Appwrite's rowId format and length constraints.
 */
export function deriveIdempotencyRowId(scopedKey: string): string {

  return createHash('sha256').update(scopedKey).digest('hex').slice(0, 36);
}

export function fingerprintRequest(payload: object): string {

  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export const computeRequestFingerprint = fingerprintRequest;

export function encodeIdempotencyResponse(requestFingerprint: string, body: object): string {

  return JSON.stringify({ version: 1, requestFingerprint, body });
}

function parseCachedReceipt<T>(
  row: IdempotencyLogRow,
  requestFingerprint: string,
  responseSchema: z.ZodType<T>
): { body: T; status: number } {

  let stored: unknown;
  try {
    stored = JSON.parse(row.responseBody);
  } catch {
    throw new IdempotencyConflictError();
  }

  const envelope = CachedEnvelopeSchema.safeParse(stored);
  if (!envelope.success || envelope.data.requestFingerprint !== requestFingerprint) {
    throw new IdempotencyConflictError();
  }

  const response = responseSchema.safeParse(envelope.data.body);
  if (!response.success) {
    throw new IdempotencyConflictError();
  }

  return { body: response.data, status: row.responseStatus };
}

/**
 * Looks up an existing idempotency receipt by deterministic row ID before or inside a transaction.
 * Returns null if no receipt exists yet, or throws IdempotencyConflictError on fingerprint mismatch.
 */
export async function readIdempotencyReceipt<T>(
  scopedKey: string,
  requestFingerprint: string,
  responseSchema: z.ZodType<T>,
  transactionId?: string
): Promise<{ body: T; status: number } | null> {

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();
  const rowId = deriveIdempotencyRowId(scopedKey);

  try {
    const existing = await tablesDB.getRow<IdempotencyLogRow>({
      databaseId,
      tableId: CORE_TABLES.IDEMPOTENCY_LOGS,
      rowId,
      ...(transactionId ? { transactionId } : {}),
    });

    return parseCachedReceipt(existing, requestFingerprint, responseSchema);
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

export interface IdempotencyReceiptParams {
  scopedKey: string;
  requestFingerprint: string;
  responseStatus: number;
  body: object;
}

/**
 * Builds the receipt row with its deterministic ID, so it can be staged with the rest of a
 * transaction in one request; a concurrent duplicate key then fails the whole commit.
 */
export function buildIdempotencyReceiptRow(params: IdempotencyReceiptParams): {
  rowId: string;
  data: { idempotencyKey: string; responseStatus: number; responseBody: string };
} {

  return {
    rowId: deriveIdempotencyRowId(params.scopedKey),
    data: {
      idempotencyKey: params.scopedKey,
      responseStatus: params.responseStatus,
      responseBody: encodeIdempotencyResponse(params.requestFingerprint, params.body),
    },
  };
}

/**
 * Stages an idempotency receipt row inside an active TablesDB OCC transaction.
 */
export async function stageIdempotencyReceipt(
  tx: TablesDbTransactionContext,
  params: IdempotencyReceiptParams
): Promise<IdempotencyLogRow> {

  const receipt = buildIdempotencyReceiptRow(params);

  return tx.tablesDB.createRow<IdempotencyLogRow>({
    databaseId: tx.databaseId,
    tableId: CORE_TABLES.IDEMPOTENCY_LOGS,
    rowId: receipt.rowId,
    data: receipt.data,
    transactionId: tx.transactionId,
  });
}

function delay(ms: number): Promise<void> {

  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Performs bounded retry-read conflict recovery after a 409 unique/transaction conflict
 * on idempotency_logs, returning the winning receipt if the request fingerprint matches.
 */
export async function resolveIdempotencyConflict<T>(
  scopedKey: string,
  requestFingerprint: string,
  responseSchema: z.ZodType<T>,
  maxAttempts: number = 4
): Promise<{ body: T; status: number } | null> {

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const receipt = await readIdempotencyReceipt(
      scopedKey,
      requestFingerprint,
      responseSchema
    );

    if (receipt) {
      return receipt;
    }

    if (attempt < maxAttempts - 1) {
      await delay(30 * (attempt + 1));
    }
  }

  return null;
}

export function isIdempotencyDuplicateCommitError(error: unknown): boolean {

  return isUniqueViolationError(error) || isTransactionConflictError(error);
}
