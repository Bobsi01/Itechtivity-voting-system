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

## 1. Cryptographic Token Contract (`src/lib/crypto/stub-tokens.ts`)

Enforce [.agents/rules/security.md](../../rules/security.md) (Sections 1–3). Use native Node.js `node:crypto` with zero third-party cryptographic dependencies, and always verify QR payloads **in memory before any Appwrite TablesDB call**.

### Authoritative Exports (`src/lib/crypto/stub-tokens.ts`)
* `StubTokenData` (`{ stubSerial: string; slotNumber: number }`)
* `getVerifiedHmacSecret(): string` — throws if `EVENT_HMAC_SECRET` is missing or shorter than 32 characters.
* `generateStubSignature(stubSerial, slotNumber, secretKey): string` — HMAC-SHA256 of `${stubSerial}:${slotNumber}`, truncated to 24 base64url chars.
* `generateStubVerificationCode(stubSerial, slotNumber, secretKey): string` — HMAC-SHA256 of `${stubSerial}:${slotNumber}:PIN`, truncated to 8 uppercase hex chars for manual printed fallback.
* `encodeStubPayload(stubSerial, slotNumber, secretKey): string` — encodes `${stubSerial}|${slotNumber}|${signature}` as `base64url` (never embed URLs in stub QRs).
* `verifyStubPayload(payloadInput, secretKey): { isValid: boolean; data?: StubTokenData }` — accepts either:
  1. Manual fallback: `<stubSerial>.<PIN>` or `<stubSerial>:<PIN>` (8-char PIN or 24-char signature), matched against `SERIAL_REGEX` (`^[A-Z0-9]+-[A-Z0-9]+-[0-9]{4}-S[1-6]$`).
  2. Encoded QR payload: `base64url("<stubSerial>|<slotNumber>|<24-char-sig>")`.
  All comparisons pass through a byte-length guard (`expectedBuffer.byteLength !== providedBuffer.byteLength`) before `crypto.timingSafeEqual`.

### Mandatory Pre-DB Call Order (`src/app/api/vote/route.ts`)
1. `getVerifiedSessionClaims()` (in-memory session cookie HMAC + role check).
2. Input rate limit (`vote-input:${session.userId}:${session.accountVersion}`), `validateIdempotencyKey(...)`, `readBoundedJson(...)`, Zod parse (`boothId` validated against Appwrite ID regex `^[a-zA-Z0-9_.-]{1,64}$`), and `EXHIBITOR` booth binding (`session.boothId === boothId`).
3. `verifyStubPayload(qrPayload.trim(), getVerifiedHmacSecret())` **in memory**.
4. `getCurrentUser()` (live `accountVersion` check in `itech2027-core.users`), booth rate limit (`vote:${session.boothId || clientIp}`), then idempotency lookup and OCC transaction.

---

## 2. Atomic Single-Use TablesDB OCC Redemption (`src/app/api/vote/route.ts`)

Never hand-roll raw `createTransaction` retry loops in handlers; always use `runTablesDbTransaction` and error classifiers from `src/lib/db/tablesdb.ts` (`CORE_TABLES`, `deriveTallyRowId`, `isTransactionConflictError`, `isUniqueViolationError`, `isNotFoundError`).

### Required Inside-Transaction Steps
1. **Event Gate:** Read `event_config` via rowId `'singleton'` (with `Query.limit(1)` fallback on 404) and assert `isVotingOpen === true` (`403 VOTING_IS_CLOSED`).
2. **Stub & Card State Assertions:** Look up `ticket_stubs` by `stubSerial`:
   * Missing -> `404 TICKET_NOT_FOUND`.
   * `status === 'REDEEMED'` -> run inside-tx `readIdempotencyReceipt(...)` replay check; return cached `200` on matching retry or `409 TICKET_ALREADY_REDEEMED`.
   * `status !== 'ACTIVATED'` or `stub.slotNumber !== slotNumber` -> `400 TICKET_NOT_ACTIVATED` / `400`.
   * Fetch parent `bingo_cards` by `stub.bingoCardId` and assert `status === 'ACTIVATED'`.
3. **Award Resolution:** Resolve active global `awards` row (`stub.awardId` or `slotNumber`, asserting `isActive === true`).
4. **Atomic Staged Writes (all sharing `transactionId: tx.transactionId`):**
   * `updateRow` on `ticket_stubs` setting `status: StubStatus.REDEEMED`.
   * `createRow` on `votes` with deterministic `rowId: stub.$id` (backed by `UNIQUE(ticketStubId)`) including denormalized `stubSerial`, `cardSerial`, `awardTitle`, and `scannedAt`.
   * Resolve deterministic 36-char tally ID via `deriveTallyRowId(boothId, award.$id)` (never concatenate raw IDs with `_`, which can exceed Appwrite's 36-char `$id` limit). Check `booth_award_tallies` with `getRow`; stage `incrementRowColumn` (`voteCount + 1`) if present or `createRow` (`voteCount: 1`) on first vote.
   * Stage `recordAuditLog(...)` (`src/lib/audit/log.ts`) and `stageIdempotencyReceipt(...)` (`src/lib/security/idempotency.ts`).
5. **Commit & Conflict Handling:** `runTablesDbTransaction` commits atomically, rolls back on any thrown error, and retries only on `isTransactionConflictError` (`code === 409 && type === 'transaction_conflict'`, distinct from `isUniqueViolationError`).

```typescript
// Canonical pattern (see src/app/api/vote/route.ts for full validation & error mapping)
const tallyRowId = deriveTallyRowId(boothId, award.$id);

const outcome = await runTablesDbTransaction(async (tx) => {

  await tx.tablesDB.updateRow({
    databaseId: tx.databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    rowId: stub.$id,
    data: { status: StubStatus.REDEEMED },
    transactionId: tx.transactionId,
  });

  await tx.tablesDB.createRow({
    databaseId: tx.databaseId,
    tableId: CORE_TABLES.VOTES,
    rowId: stub.$id,
    data: {
      ticketStubId: stub.$id,
      boothId,
      awardId: award.$id,
      scannedByUserId: session.userId,
      stubSerial,
      cardSerial: parentCard.cardSerial,
      awardTitle: award.title,
      scannedAt,
    },
    transactionId: tx.transactionId,
  });

  // Increment existing tally row or create it on the first vote for (boothId, award.$id)
  if (existingTally) {
    await tx.tablesDB.incrementRowColumn({
      databaseId: tx.databaseId,
      tableId: CORE_TABLES.BOOTH_AWARD_TALLIES,
      rowId: tallyRowId,
      column: 'voteCount',
      value: 1,
      transactionId: tx.transactionId,
    });
  } else {
    await tx.tablesDB.createRow({
      databaseId: tx.databaseId,
      tableId: CORE_TABLES.BOOTH_AWARD_TALLIES,
      rowId: tallyRowId,
      data: { boothId, awardId: award.$id, voteCount: 1 },
      transactionId: tx.transactionId,
    });
  }

  await stageIdempotencyReceipt(tx, {
    scopedKey: scopedIdempotencyKey,
    requestFingerprint,
    responseStatus: 200,
    body: responsePayload,
  });
  return { kind: 'success' as const, responsePayload };
});
```

### Registration Single-Bind Lock (`src/app/api/registration/bind/route.ts`)
Apply the same OCC pattern for card activation: stage deterministic `$id = card.$id` rows into `CORE_TABLES.CARD_ACTIVATIONS` inside `runTablesDbTransaction` before updating `bingo_cards` (`GENERATED -> ACTIVATED`) and `ticket_stubs` (`INACTIVE -> ACTIVATED`) so concurrent clerks cannot bind the same card twice.

---

## 3. TablesDB Idempotency Protocol (`src/lib/security/idempotency.ts`)

Idempotency receipts live in `itech2027-core.idempotency_logs` (server-only `[]` permissions, `UNIQUE(idempotencyKey)`, deterministic 36-char `$id = sha256(scopedKey).slice(0, 36)`), surviving ephemeral Appwrite Sites container replacements without Redis.

### Authoritative Exports (`src/lib/security/idempotency.ts`)
* `validateIdempotencyKey(rawKey)` — trims and validates `^[a-zA-Z0-9:._-]{8,128}$`.
* `buildScopedIdempotencyKey(scopePrefix, rawKey)` — scopes keys server-side (`${boothId}:${rawKey}` for voting, `reg:${session.userId}:${rawKey}` for registration).
* `deriveIdempotencyRowId(scopedKey)` — 36-char lowercase SHA-256 hex row ID.
* `fingerprintRequest(payload)` (alias `computeRequestFingerprint`) — SHA-256 hex of serialized request inputs.
* `readIdempotencyReceipt<T>(scopedKey, requestFingerprint, responseSchema, transactionId?)` — returns `{ body, status } | null`, or throws `IdempotencyConflictError` (`409 IDEMPOTENCY_KEY_CONFLICT`) on fingerprint/schema mismatch.
* `stageIdempotencyReceipt(tx, { scopedKey, requestFingerprint, responseStatus, body })` — stages the versioned envelope (`{ version: 1, requestFingerprint, body }`) inside the active TablesDB transaction.
* `isIdempotencyDuplicateCommitError(error)` & `resolveIdempotencyConflict<T>(scopedKey, requestFingerprint, responseSchema)` — bounded retry-read recovery when a concurrent identical request wins the race on commit.

---

## 4. Verification
Run `npm run test:crypto`, `npm run test:e2e:flow`, `npm run test:registration-gate`, and `npm run test:audit` after modifying token cryptography, OCC transactions, or idempotency logic.
