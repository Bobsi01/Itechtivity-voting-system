---
name: qr-crypto-idempotency
description: >-
  Procedures for HMAC-SHA256 signed QR stubs, the vote redemption pipeline, the registration
  single-bind lock, and idempotent mobile retries on Appwrite TablesDB. Use when implementing,
  changing, or testing ticket signing, scanning, redemption, card binding, or retry handling.
  Do not use for UI styling, camera components, or Storage uploads.
---

# QR Cryptography and Idempotent Redemption Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

This skill is the single home for the vote and bind pipelines. The invariants they satisfy are in [security 1-3](../../rules/security.md); changing a signing algorithm or token format requires human approval ([security 7](../../rules/security.md#7-approval-boundaries)).

## 1. Token module (`src/lib/crypto/stub-tokens.ts`)

| Export | Contract |
|---|---|
| `getVerifiedHmacSecret()` | Returns `EVENT_HMAC_SECRET`; throws if missing or shorter than 32 characters. |
| `generateStubSignature(stubSerial, slotNumber, secret)` | HMAC-SHA256 of `${stubSerial}:${slotNumber}`, base64url, truncated to 24 characters. |
| `generateStubVerificationCode(stubSerial, slotNumber, secret)` | HMAC-SHA256 of `${stubSerial}:${slotNumber}:PIN`, 8 uppercase hex characters, printed for manual entry. |
| `encodeStubPayload(stubSerial, slotNumber, secret)` | base64url of `${stubSerial}\|${slotNumber}\|${signature}`. Never put URLs in stub QRs. |
| `verifyStubPayload(input, secret)` | Returns `{ isValid, data?: { stubSerial, slotNumber } }`. Accepts the encoded QR payload or manual `<stubSerial>.<PIN>` / `<stubSerial>:<PIN>` (8-character PIN or 24-character signature). Every comparison is length-guarded before `timingSafeEqual`. |

## 2. Vote redemption pipeline (`src/app/api/vote/route.ts`)

### 2.1 Before the database (in this order)

1. `getVerifiedSessionClaims()`; role must be `EXHIBITOR` or `ADMIN`.
2. Session input rate limit (`vote-input:${userId}:${accountVersion}`).
3. `validateIdempotencyKey(header)`; missing or malformed returns `400 MISSING_IDEMPOTENCY_KEY`.
4. `readBoundedJson` and Zod parse (`boothId` matches the Appwrite ID pattern, not `.uuid()`).
5. Exhibitor booth binding: `session.boothId === boothId`, else `403 FORBIDDEN_BOOTH_MISMATCH`.
6. `verifyStubPayload(qrPayload.trim(), getVerifiedHmacSecret())`, else `400 TAMPERED_OR_INVALID_QR_CODE`.

### 2.2 Database phase

7. `getCurrentUser()` (live account check), then the per-booth rate limit (`vote:${boothId or clientIp}`).
8. Scope the key with `buildScopedIdempotencyKey(boothId, rawKey)` and compute `fingerprintRequest({ boothId, stubSerial, slotNumber })`.
9. `readIdempotencyReceipt(...)` before the transaction: a stored receipt with a matching fingerprint returns the cached response; a mismatch returns `409 IDEMPOTENCY_KEY_CONFLICT`.
10. Inside `runTablesDbTransaction`:
    - Read `event_config` (row `singleton`, with a `Query.limit(1)` fallback on 404); closed returns `403 VOTING_IS_CLOSED`.
    - Find the stub by `stubSerial`: missing returns `404 TICKET_NOT_FOUND`; `REDEEMED` re-checks the receipt inside the transaction and otherwise returns `409 TICKET_ALREADY_REDEEMED`; any other non-`ACTIVATED` status returns `400 TICKET_NOT_ACTIVATED`; a slot mismatch returns `400 AWARD_SLOT_MISMATCH`.
    - Load the parent card and require `ACTIVATED`; resolve an active award for the slot (`400 AWARD_SLOT_NOT_CONFIGURED` if none).
    - Stage, all with `transactionId: tx.transactionId`: stub `-> REDEEMED`; `votes` row with `rowId: stub.$id`; tally increment or create; `recordAuditLog`; `stageIdempotencyReceipt`.
11. After commit: best-effort Realtime broadcast and leaderboard trigger (failures log a warning only).

```typescript
// Condensed staged writes; see src/app/api/vote/route.ts for validation and error mapping
const tallyRowId = deriveTallyRowId(boothId, award.$id);

const outcome = await runTablesDbTransaction(async (tx) => {

  await tx.tablesDB.updateRow({
    databaseId: tx.databaseId,
    tableId: CORE_TABLES.TICKET_STUBS,
    rowId: stub.$id,
    data: { status: StubStatus.REDEEMED },
    transactionId: tx.transactionId,
  });

  // Deterministic rowId plus UNIQUE(ticketStubId) makes a second redemption fail at commit
  await tx.tablesDB.createRow({
    databaseId: tx.databaseId,
    tableId: CORE_TABLES.VOTES,
    rowId: stub.$id,
    data: { ticketStubId: stub.$id, boothId, awardId: award.$id, scannedByUserId: session.userId, stubSerial, cardSerial: parentCard.cardSerial, awardTitle: award.title, scannedAt },
    transactionId: tx.transactionId,
  });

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

  await stageIdempotencyReceipt(tx, { scopedKey: scopedIdempotencyKey, requestFingerprint, responseStatus: 200, body: responsePayload });
  return { kind: 'success' as const, responsePayload };
});
```

Rules for this code:

- Never hand-roll `createTransaction` retry loops; `runTablesDbTransaction` retries only on `isTransactionConflictError` (`409 transaction_conflict`), which is distinct from `isUniqueViolationError`.
- Build the tally ID with `deriveTallyRowId`; concatenating raw IDs can exceed the 36-character `$id` limit.

## 3. Registration single-bind lock (`src/app/api/registration/bind/route.ts`)

Same shape as voting, scoped with `buildScopedIdempotencyKey(\`reg:${session.userId}\`, rawKey)`. Inside one transaction: require registration open (`REGISTRATION_CLOSED`), require every card `GENERATED`, create `card_activations` rows with `rowId: card.$id` (the lock that stops two clerks binding one card), move cards to `ACTIVATED` and their stubs `INACTIVE -> ACTIVATED`, update `demographic_stats`, then stage the audit log and idempotency receipt.

## 4. Idempotency module (`src/lib/security/idempotency.ts`)

| Export | Purpose |
|---|---|
| `validateIdempotencyKey(raw)` | Trims and checks `^[a-zA-Z0-9:._-]{8,128}$`; returns the key or null. |
| `buildScopedIdempotencyKey(scope, raw)` | Prefixes the key with the server-derived scope. |
| `deriveIdempotencyRowId(scopedKey)` | 36-character lowercase SHA-256 hex row ID. |
| `fingerprintRequest(payload)` (alias `computeRequestFingerprint`) | SHA-256 of the validated request inputs. |
| `readIdempotencyReceipt(scopedKey, fingerprint, schema, transactionId?)` | Returns `{ body, status }` or null; throws `IdempotencyConflictError` on mismatch. |
| `stageIdempotencyReceipt(tx, { scopedKey, requestFingerprint, responseStatus, body })` | Stages the versioned receipt inside the transaction. |
| `isIdempotencyDuplicateCommitError(error)`, `resolveIdempotencyConflict(...)` | When a concurrent identical request commits first, re-read the winner and return its response or a 409. |

Receipts live in `itech2027-core.idempotency_logs` and are purged by the `cleanup-idempotency-sessions` function.

## 5. Verification

`npm run test:crypto`, `npm run test:e2e:flow`, `npm run test:registration-gate`, and `npm run test:audit`.
