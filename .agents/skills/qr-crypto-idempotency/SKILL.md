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
| `verifyStubPayload(input, secret)` | Returns `{ isValid, data?: { stubSerial, slotNumber } }`. Accepts the encoded QR payload or manual `<stubSerial>.<PIN>` / `<stubSerial>:<PIN>` (8-character PIN or 24-character signature). A manual serial and PIN may be typed in any letter case with one optional leading `#`; the 24-character signature stays case sensitive. Every comparison is length-guarded before `timingSafeEqual`. |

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
9. Open `runTablesDbTransaction` and do all remaining work inside its callback:
   1. **First reads, in one `Promise.all`:** the receipt, `readEventConfigRow`, the stub by `stubSerial`, and the booth.
   2. **Replay first:** a receipt with a matching fingerprint returns the stored response; a different fingerprint throws `IdempotencyConflictError` (`409 IDEMPOTENCY_KEY_CONFLICT`).
   3. **Preconditions:** voting closed `403 VOTING_IS_CLOSED`; no stub `404 TICKET_NOT_FOUND`; stub `REDEEMED` re-reads the receipt (a concurrent identical request may have just committed), then `409 TICKET_ALREADY_REDEEMED`; stub `VOID` (a voided card's stub, voted or not), or an unactivated stub whose card is `VOID`, `400 CARD_VOIDED`; any other status than `ACTIVATED` `400 TICKET_NOT_ACTIVATED`.
   4. **Second reads, in one `Promise.all`:** the parent card, the award from `stub.awardId`, and its tally. The card must be `ACTIVATED` (`400 CARD_VOIDED` when void, otherwise `400 TICKET_NOT_ACTIVATED`), the slot must match (`400 AWARD_SLOT_MISMATCH`), the booth must exist (`404 BOOTH_NOT_FOUND`), and the award must be active (`400 AWARD_SLOT_NOT_CONFIGURED`). Only stubs without a usable `awardId` look the award up by slot.
   5. **One `stageOperations(tx, [...])` call for every write:** the stub claim from `buildStubClaimOperation(stub)`; stub `-> REDEEMED`; `votes` row with `rowId: stub.$id`; tally increment or create; receipt from `buildIdempotencyReceiptRow`; audit row from `buildAuditLogRow`.
10. After commit: `void broadcastVoteEvent(...)`. It is best-effort and not awaited, so the scanner never waits for it.

The working code is the POST handler in `src/app/api/vote/route.ts`; read it instead of copying a snippet. When changing it:

- **Keep the round trips.** Independent reads stay in `Promise.all` and writes stay in one `stageOperations` call. Awaiting rows one at a time undoes the event-day latency work; `npm run test:perf` checks the call pattern.
- **Do not add per-vote side effects.** The leaderboard trigger and the separate audit broadcast were removed on purpose because each multiplied load on every vote.
- **Read preconditions live.** Never serve them from `src/lib/cache/reference-data.ts`; a voting freeze must apply at once.
- **Never hand-roll transaction retries.** `runTablesDbTransaction` retries only on `isTransactionConflictError` (`409 transaction_conflict`), which is distinct from `isUniqueViolationError`.
- **Build tally IDs with `deriveTallyRowId`.** Concatenated raw IDs can exceed the 36-character `$id` limit.

### 2.3 Void and restore (`PATCH /api/admin/cards`)

One transaction: read the card and its stubs, then the votes, then the tallies those votes belong to; `planStubVoid` or `planStubRestore` and `planTallyChange` (`src/lib/cards/card-status-change.ts`) build one `stageOperations` call with a claim per stub written. Tally changes are relative (`increment`, `decrement` with `min: 0`), so votes for other cards are not overwritten. Both also claim the card row: a repeated void can find every stub already void and would have nothing else to claim, and a refund (`POST /api/admin/cards/refund`) claims it so a refunded card stays void. `npm run test:qa-fixes` covers the races with and without Appwrite's timestamp check. Policy: [security 2](../../rules/security.md#2-state-machines-and-atomic-single-redemption).

## 3. Registration single-bind lock (`src/app/api/registration/bind/route.ts`)

Same shape as voting: parallel reads, then one `stageOperations` call inside `runTablesDbTransaction`. The key is scoped with the prefix `reg:${session.userId}`.

- **Preconditions:** registration open (`REGISTRATION_CLOSED`), every card found and `GENERATED`, every stub `INACTIVE`.
- **Writes:** the `registration_transactions` row; `card_activations` rows with `$id: card.$id` (the lock that stops two clerks binding one card); cards `-> ACTIVATED`; stubs `INACTIVE -> ACTIVATED`; `demographic_stats`; the idempotency receipt; the audit row.
- **Large sales:** read and write cards and stubs in chunks of 100 IDs, using the `bulkCreate` and `bulkUpdate` operations.

## 4. Idempotency module (`src/lib/security/idempotency.ts`)

Signatures are in the source. What to know before using them:

- **Order:** `validateIdempotencyKey`, then `buildScopedIdempotencyKey` with a server-derived scope, then `fingerprintRequest` over the validated inputs only.
- **Reading:** `readIdempotencyReceipt` returns `{ body, status }` or null, and throws `IdempotencyConflictError` when the fingerprint differs.
- **Writing:** use `buildIdempotencyReceiptRow` and add the row to the `stageOperations` batch. `stageIdempotencyReceipt` costs an extra round trip.
- **Losing a race:** when `isIdempotencyDuplicateCommitError(error)` is true, call `resolveIdempotencyConflict` to return the winner's response.

Receipts live in `itech2027-core.idempotency_logs` and are purged by the `cleanup-idempotency-sessions` function. Stub claims (keys starting `stub-claim:`) share the table; they only matter while a transaction is open, so purging them is safe.

## 5. Verification

Start with the suites that need no database: `npm run test:crypto`, `npm run test:perf` and `npm run test:audit`. Then run `npm run test:e2e:flow`, `npm run test:registration-gate` and, after any change to votes, voids or stub claims, `npm run test:void-races` against local or isolated Appwrite; all refuse to run against the live project.
