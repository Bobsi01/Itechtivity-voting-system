---
name: qr-crypto-idempotency
description: >-
  Procedures for generating and verifying HMAC-SHA256 signed QR codes, enforcing single-use
  redemption, and handling idempotent mobile scan retries in Appwrite TablesDB. Use when implementing
  or testing ticket generation, ticket scanning, cryptographic signatures, or anti-double-spend logic.
  Do not use for UI styling, client-side camera scanning components, or Appwrite Storage uploads.
---

# QR Cryptography & Idempotent Redemption Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Cryptographic Token Generation & Verification (`src/lib/crypto/stub-tokens.ts`)

Use native Node.js `node:crypto` with zero third-party cryptographic dependencies, and require `EVENT_HMAC_SECRET` to be at least 32 characters via `getVerifiedHmacSecret()`:

```typescript
import crypto from 'node:crypto';

export interface StubTokenData {
  stubSerial: string;
  slotNumber: number;
}

const SERIAL_REGEX = /^[A-Z0-9]+-[A-Z0-9]+-[0-9]{4}-S[1-6]$/;

export function getVerifiedHmacSecret(): string {

  const secret = process.env.EVENT_HMAC_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('CRITICAL: EVENT_HMAC_SECRET environment variable is missing or shorter than 32 characters.');
  }

  return secret;
}

export function generateStubSignature(
  stubSerial: string,
  slotNumber: number,
  secretKey: string
): string {

  const hmac = crypto.createHmac('sha256', secretKey);
  hmac.update(`${stubSerial}:${slotNumber}`);

  // Truncate HMAC-SHA256 to a URL-safe 24-character base64url token
  return hmac.digest('base64url').slice(0, 24);
}

export function generateStubVerificationCode(
  stubSerial: string,
  slotNumber: number,
  secretKey: string
): string {

  const hmac = crypto.createHmac('sha256', secretKey);
  hmac.update(`${stubSerial}:${slotNumber}:PIN`);

  // 8-character uppercase hex PIN printed on physical stubs for manual fallback
  return hmac.digest('hex').slice(0, 8).toUpperCase();
}

function timingSafeEqualString(expected: string, provided: string): boolean {

  const expectedBuffer = Buffer.from(expected, 'utf8');
  const providedBuffer = Buffer.from(provided, 'utf8');

  // Guard byte length before timingSafeEqual to avoid fatal TypeError on mismatched inputs
  if (expectedBuffer.byteLength !== providedBuffer.byteLength) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}

export function encodeStubPayload(
  stubSerial: string,
  slotNumber: number,
  secretKey: string
): string {

  const signature = generateStubSignature(stubSerial, slotNumber, secretKey);
  const rawString = `${stubSerial}|${slotNumber}|${signature}`;

  return Buffer.from(rawString, 'utf8').toString('base64url');
}

export function verifyStubPayload(
  payloadInput: string,
  secretKey: string
): { isValid: boolean; data?: StubTokenData } {

  try {
    const trimmed = payloadInput.trim();

    // Case 1: Human-entered manual token `<stubSerial>.<PIN>` or `<stubSerial>:<PIN>`
    const manualMatch = trimmed.match(/^([A-Za-z0-9]+-[A-Za-z0-9]+-[0-9]{4}-S([1-6]))[.:]([A-Za-z0-9_-]{8,24})$/);
    if (manualMatch) {
      const normalizedSerial = manualMatch[1].toUpperCase();
      const slotNumber = Number(manualMatch[2]);
      const providedToken = manualMatch[3];

      if (!SERIAL_REGEX.test(normalizedSerial)) {
        return { isValid: false };
      }

      const expectedPin = generateStubVerificationCode(normalizedSerial, slotNumber, secretKey);
      const expectedFullSig = generateStubSignature(normalizedSerial, slotNumber, secretKey);
      const isPinMatch = timingSafeEqualString(expectedPin, providedToken.toUpperCase());
      const isFullSigMatch = timingSafeEqualString(expectedFullSig, providedToken);

      if (!isPinMatch && !isFullSigMatch) {
        return { isValid: false };
      }

      return { isValid: true, data: { stubSerial: normalizedSerial, slotNumber } };
    }

    // Case 2: Base64URL encoded QR payload (`<stubSerial>|<slotNumber>|<signature>`)
    const rawString = Buffer.from(trimmed, 'base64url').toString('utf8');
    const parts = rawString.split('|');
    if (parts.length !== 3) {
      return { isValid: false };
    }

    const [stubSerial, slotStr, providedSignature] = parts;
    if (!/^[1-6]$/.test(slotStr) || !stubSerial || !providedSignature || !SERIAL_REGEX.test(stubSerial)) {
      return { isValid: false };
    }

    const slotNumber = Number(slotStr);
    const expectedSignature = generateStubSignature(stubSerial, slotNumber, secretKey);
    if (!timingSafeEqualString(expectedSignature, providedSignature)) {
      return { isValid: false };
    }

    return { isValid: true, data: { stubSerial, slotNumber } };
  } catch {
    return { isValid: false };
  }
}
```

### In-Memory Verification Before Database Access
Always run `verifyStubPayload(payloadInput, secretKey)` in memory before touching Appwrite TablesDB.

## 2. Compact QR Code & Manual Fallback Format
* Do not put URLs inside the QR code.
* **Encoded QR Payload:** `base64url("<stubSerial>|<slotNumber>|<24-char-sig>")` (for example, `B27-B01-0001-S3|3|<24-char-sig>` encoded via `encodeStubPayload`), rendered as a vector QR with error correction level `M` (`src/lib/pdf/vector-qr.ts`).
* **Manual Fallback Format:** `<stubSerial>.<8-char-hex-PIN>` or `<stubSerial>:<8-char-hex-PIN>` (for example, `B27-B01-0001-S1.9F4A2C8E`), matching `SERIAL_REGEX` (`^[A-Z0-9]+-[A-Z0-9]+-[0-9]{4}-S[1-6]$`).

## 3. Atomic Single-Use TablesDB Execution (`src/app/api/vote/route.ts`)

Never perform unprotected check-then-act mutations outside an interactive transaction. Execute vote redemption through `runTablesDbTransaction` (`src/lib/db/tablesdb.ts`) using an **Appwrite TablesDB Optimistic Concurrency Control (OCC) interactive transaction** (`createTransaction`, staged operations, `updateTransaction({ transactionId, commit: true })`, automatic `rollback` on any error, and bounded retry on `409 transaction_conflict`):

1. Assert inside the transaction that `event_config.isVotingOpen === true`, parent `bingo_cards.status === 'ACTIVATED'`, and target `ticket_stubs.status === 'ACTIVATED'`. Map structured failures (`403`, `404`, `409`, `400`) instead of returning HTTP `500`.
2. Resolve the active `awards` row (falling back to `slotNumber` when `ticket_stubs.awardId` is nullable).
3. Stage `updateRow` on `ticket_stubs` setting `status: 'REDEEMED'`.
4. Stage `createRow` on `votes` with deterministic `$id = stub.$id` (backed by a `UNIQUE(ticketStubId)` index as the unbreachable anti-double-spend backstop).
5. Stage `incrementRowColumn` on `booth_award_tallies` for the `(boothId, awardId)` tally row.
6. Stage `createRow` on `audit_logs` and `idempotency_logs`, then commit atomically.

```typescript
import { ID, Query, type TablesDB } from 'node-appwrite';

const CORE_DB_ID = process.env.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';
const MAX_OCC_RETRIES = 3;

interface VoteCommitInput {
  stubSerial: string;
  slotNumber: number;
  boothId: string;
  userId: string;
  clientIp: string;
  scopedIdempotencyKey: string;
  idempotencyRowId: string;
  requestFingerprint: string;
}

type RedemptionOutcome =
  | { success: true; voteId: string; awardId: string; awardTitle: string; slotNumber: number }
  | { success: false; errorStatus: string; httpCode: number };

function isTransactionConflict(error: unknown): boolean {

  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: number }).code === 409
  );
}

export async function redeemTicketStubWithOcc(
  tablesDB: TablesDB,
  input: VoteCommitInput
): Promise<RedemptionOutcome> {

  for (let attempt = 1; attempt <= MAX_OCC_RETRIES; attempt++) {
    const tx = await tablesDB.createTransaction();

    try {
      const configList = await tablesDB.listRows({
        databaseId: CORE_DB_ID,
        tableId: 'event_config',
        queries: [Query.limit(1)],
      });
      const config = configList.rows[0] as { isVotingOpen?: boolean } | undefined;
      if (!config?.isVotingOpen) {
        await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { success: false, errorStatus: 'VOTING_IS_CLOSED', httpCode: 403 };
      }

      const stubList = await tablesDB.listRows({
        databaseId: CORE_DB_ID,
        tableId: 'ticket_stubs',
        queries: [Query.equal('stubSerial', input.stubSerial), Query.limit(1)],
      });
      const stub = stubList.rows[0] as
        | { $id: string; status: string; bingoCardId: string; awardId: string | null; slotNumber: number }
        | undefined;

      if (!stub) {
        await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { success: false, errorStatus: 'TICKET_NOT_FOUND', httpCode: 404 };
      }
      if (stub.status === 'REDEEMED') {
        await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { success: false, errorStatus: 'TICKET_ALREADY_REDEEMED', httpCode: 409 };
      }
      if (stub.status !== 'ACTIVATED') {
        await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { success: false, errorStatus: 'TICKET_NOT_ACTIVATED', httpCode: 400 };
      }

      const parentCard = (await tablesDB.getRow({
        databaseId: CORE_DB_ID,
        tableId: 'bingo_cards',
        rowId: stub.bingoCardId,
      })) as { $id: string; status: string };

      if (parentCard.status !== 'ACTIVATED') {
        await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { success: false, errorStatus: 'TICKET_NOT_ACTIVATED', httpCode: 400 };
      }

      const awardQuery = stub.awardId
        ? [Query.equal('$id', stub.awardId), Query.limit(1)]
        : [Query.equal('slotNumber', stub.slotNumber || input.slotNumber), Query.limit(1)];
      const awardList = await tablesDB.listRows({
        databaseId: CORE_DB_ID,
        tableId: 'awards',
        queries: awardQuery,
      });
      const award = awardList.rows[0] as
        | { $id: string; title: string; slotNumber: number; isActive: boolean }
        | undefined;

      if (!award || !award.isActive) {
        await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { success: false, errorStatus: 'AWARD_SLOT_NOT_CONFIGURED', httpCode: 400 };
      }

      const tallyRowId = `${input.boothId}_${award.$id}`;
      const successPayload = {
        success: true as const,
        voteId: stub.$id,
        awardId: award.$id,
        awardTitle: award.title,
        slotNumber: award.slotNumber,
      };

      // Stage atomic state transition, deterministic vote creation, tally increment, audit, and idempotency log
      await tablesDB.updateRow({
        databaseId: CORE_DB_ID,
        tableId: 'ticket_stubs',
        rowId: stub.$id,
        data: { status: 'REDEEMED' },
        transactionId: tx.$id,
      });

      await tablesDB.createRow({
        databaseId: CORE_DB_ID,
        tableId: 'votes',
        rowId: stub.$id,
        data: {
          ticketStubId: stub.$id,
          boothId: input.boothId,
          awardId: award.$id,
          scannedByUserId: input.userId,
        },
        transactionId: tx.$id,
      });

      await tablesDB.incrementRowColumn({
        databaseId: CORE_DB_ID,
        tableId: 'booth_award_tallies',
        rowId: tallyRowId,
        column: 'voteCount',
        value: 1,
        transactionId: tx.$id,
      });

      await tablesDB.createRow({
        databaseId: CORE_DB_ID,
        tableId: 'audit_logs',
        rowId: ID.unique(),
        data: {
          userId: input.userId,
          action: 'VOTE_CAST',
          resource: 'VOTING',
          details: JSON.stringify({ voteId: stub.$id, stubSerial: input.stubSerial, boothId: input.boothId, awardId: award.$id }),
          ipAddress: input.clientIp,
        },
        transactionId: tx.$id,
      });

      await tablesDB.createRow({
        databaseId: CORE_DB_ID,
        tableId: 'idempotency_logs',
        rowId: input.idempotencyRowId,
        data: {
          idempotencyKey: input.scopedIdempotencyKey,
          responseStatus: 200,
          responseBody: JSON.stringify({
            version: 1,
            requestFingerprint: input.requestFingerprint,
            body: successPayload,
          }),
        },
        transactionId: tx.$id,
      });

      await tablesDB.updateTransaction({ transactionId: tx.$id, commit: true });
      return successPayload;
    } catch (error) {
      await tablesDB.updateTransaction({ transactionId: tx.$id, rollback: true }).catch(() => undefined);

      if (isTransactionConflict(error) && attempt < MAX_OCC_RETRIES) {
        continue;
      }
      throw error;
    }
  }

  return { success: false, errorStatus: 'TRANSACTION_CONFLICT_EXHAUSTED', httpCode: 409 };
}
```

## 4. TablesDB Idempotency Key Protocol (`src/lib/security/idempotency.ts`)

To survive container restarts across ephemeral Appwrite Sites instances without Redis, persist idempotency receipts in the `idempotency_logs` table (`itech2027-core`, server-API-key-only `[]` permissions) with a `UNIQUE(idempotencyKey)` index and deterministic row `$id = sha256(scopedKey).slice(0, 36)`.

### Protocol Flow
1. **Scope Key Server-Side:** `${boothId}:${rawIdempotencyKey}` for voting, `reg:${session.userId}:${rawIdempotencyKey}` for registration.
2. **Pre-Transaction Lookup:** Read `idempotency_logs` by deterministic row `$id`. If present, validate the versioned JSON envelope and compare its SHA-256 `requestFingerprint`. Return the cached response on match, or throw `IdempotencyConflictError` (`HTTP 409 IDEMPOTENCY_KEY_CONFLICT`) on mismatch.
3. **Transactional Insert:** When absent, perform the domain mutation and stage `createRow` into `idempotency_logs` inside the **same TablesDB OCC transaction**.
4. **Bounded Retry-Read Conflict Recovery:** If committing fails with HTTP `409` due to a concurrent duplicate request winning the race, re-read the winning `idempotency_logs` row (bounded retry), verify `requestFingerprint`, and return the cached response on match or `409 IDEMPOTENCY_KEY_CONFLICT` on mismatch.

```typescript
import { createHash } from 'node:crypto';
import type { TablesDB } from 'node-appwrite';
import { z } from 'zod';

const CORE_DB_ID = process.env.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';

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

export function deriveIdempotencyRowId(scopedKey: string): string {

  // Deterministic 36-char hex ID fits Appwrite row $id limits and enforces key uniqueness
  return createHash('sha256').update(scopedKey).digest('hex').slice(0, 36);
}

export function fingerprintRequest(payload: object): string {

  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function encodeIdempotencyResponse(requestFingerprint: string, body: object): string {

  return JSON.stringify({ version: 1, requestFingerprint, body });
}

export async function readIdempotencyReceipt<T>(
  tablesDB: TablesDB,
  scopedKey: string,
  requestFingerprint: string,
  responseSchema: z.ZodType<T>
): Promise<{ body: T; status: number } | null> {

  const rowId = deriveIdempotencyRowId(scopedKey);

  let existing: { responseStatus: number; responseBody: string };
  try {
    existing = (await tablesDB.getRow({
      databaseId: CORE_DB_ID,
      tableId: 'idempotency_logs',
      rowId,
    })) as { responseStatus: number; responseBody: string };
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && (error as { code?: number }).code === 404) {
      return null;
    }
    throw error;
  }

  let stored: unknown;
  try {
    stored = JSON.parse(existing.responseBody);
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

  return { body: response.data, status: existing.responseStatus };
}
```
