---
trigger: glob
globs: "src/app/api/**, src/middleware.ts, src/lib/auth/**, src/lib/crypto/**, src/lib/db/**, src/lib/security/**, src/lib/appwrite/**, src/lib/audit/**, functions/**, next.config.ts, appwrite.config.json"
description: "Security and anti-fraud policy: HMAC verification, atomic redemption, idempotency, route access, database permissions, validation, and approval boundaries."
---

# Security and Anti-Fraud Rules

This file is the single authoritative home for security policy. It states invariants; step-by-step procedures and code live in the [qr-crypto-idempotency](../skills/qr-crypto-idempotency/SKILL.md), [nextjs-app-router](../skills/nextjs-app-router/SKILL.md), and [appwrite-cloud](../skills/appwrite-cloud/SKILL.md) skills.

## 1. Cryptographic invariants

- **Verify before the database.** Verify QR stub payloads with `EVENT_HMAC_SECRET` and session cookies (`itech2027_session`) with `NEXTAUTH_SECRET`, in memory, before any TablesDB call.
- **Guard `timingSafeEqual`.** Never call `crypto.timingSafeEqual` without first checking that both buffers have equal `byteLength`; mismatched lengths throw and become a denial-of-service vector.
- **Unpredictable identifiers.** Never use sequential values for row `$id`s (cards, stubs, transactions) or for nonces and tokens. Use `crypto.randomUUID()`, `crypto.randomBytes`, `ID.unique()`, or a hash-derived deterministic ID where a rule below requires one.
- **Printed labels are not credentials.** Human-readable serials (`cardSerial`, `stubSerial`) are never trusted on their own; they must be authenticated by an HMAC signature or PIN from `src/lib/crypto/stub-tokens.ts`.
- **Use `node:crypto` only.** No third-party cryptographic dependencies.

## 2. State machines and atomic single redemption

- **Lifecycles.** `bingo_cards`: `GENERATED -> ACTIVATED` (registration bind), any non-void status `-> VOID` (admin void), and `VOID ->` its prior status (admin restore: `ACTIVATED` if the card has a registration `transactionId`, otherwise `GENERATED`). `ticket_stubs`: `INACTIVE -> ACTIVATED -> REDEEMED`; on admin void every stub of the card, `REDEEMED` ones included, moves to `VOID`; on restore a `VOID` stub with a vote row returns to `REDEEMED` and the others to `ACTIVATED` (sold card) or `INACTIVE`. A used stub can never be redeemed again. No other transitions.
- **Votes of a voided card do not count.** Void takes exactly that card's votes out of `booth_award_tallies` (never below zero) and restore adds them back; vote rows are never deleted. A `VOID` stub with a vote row means "not counted", so every list or export of votes checks it (`src/lib/cards/voided-votes.ts`). A `REDEEMED` stub is still counted, including on a card voided before this rule, so restore leaves it alone. A repeated void or restore changes nothing.
- **Refunds.** Only `ADMIN` records a refund (`POST /api/admin/cards/refund`), once, and only for a `VOID` card whose sale has a recorded cash or GCash payment. It stores that card's share of the sale in `bingo_cards.refundedAmount`; it moves no money, keeps the sale row, and never touches votes, stubs or tallies. Desk totals and the registrations export subtract it. A refunded card can never be restored: refund and restore both stage `buildCardClaimOperation(card)`, so only one of them commits.
- **Redemption preconditions.** A stub is redeemable only when voting is open, the stub is `ACTIVATED`, its parent card is `ACTIVATED`, the scanned slot matches `stub.slotNumber`, and the resolved award is active. Reject everything else.
- **Binding preconditions.** A card is bindable only when registration is open and every card in the request is `GENERATED`.
- **One transaction per state change.** Every check-then-write mutation (vote redemption, card binding, card void, restore and refund) runs inside a single `runTablesDbTransaction` (`src/lib/db/tablesdb.ts`): the precondition reads, the state transitions, tally or statistics updates, the audit log entry, and (for vote and bind, which require one per section 3) the idempotency receipt all commit or roll back together. Never perform an unprotected read-then-write outside a transaction.
- **Database backstops.** `votes` rows use deterministic `$id = stub.$id` plus `UNIQUE(ticketStubId)`; `card_activations` rows use deterministic `$id = card.$id`. These must remain so that a race that slips past application checks still fails at commit. Vote, void and restore also stage `buildStubClaimOperation(stub)` with every stub write: a row in `idempotency_logs` whose ID is derived from the stub ID and the `$updatedAt` that was read. Appwrite's conflict check compares a row's write time with the other transaction's start, so it can miss a commit still in progress; the duplicate claim cannot. Claim only a row the transaction really changes: an unchanged row keeps its `$updatedAt`, and the leftover claim would refuse every later writer.

## 3. Idempotency and replay defense

- Vote and registration-bind endpoints require an `Idempotency-Key` header matching `^[a-zA-Z0-9:._-]{8,128}$`; reject requests without one.
- Scope every key server-side to the caller context (booth for voting, staff user for registration) so one client cannot replay another's key.
- Store the receipt (response status, response body, and a SHA-256 fingerprint of the validated request) in `idempotency_logs` inside the same transaction as the mutation, keyed by a deterministic row ID derived from the scoped key.
- A retry with the same key and fingerprint returns the stored response. The same key with a different fingerprint returns `409 IDEMPOTENCY_KEY_CONFLICT`. Neither path may create records or increment tallies again.

## 4. Access control and tenant isolation

### 4.1 Route matrix

Every Route Handler and page enforces its own row. The request perimeter (`src/middleware.ts`) enforces the same rows as a second layer (defense in depth), except `/api/exhibitor/*`, which is currently enforced by its handlers only (see [OI-9](../README.md#open-issues)). A new route must be added to both layers.

| Access | Routes |
|---|---|
| Public | `/login`, `/projects`, `/validate`, `/notifications`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` |
| Public with extra gate | `/api/auth/presets` (only when `NODE_ENV === 'development'`), `/api/cards/validate` (rate limited), `/api/health/warm` (timing-safe `X-Keep-Warm-Secret` match against `KEEP_WARM_SECRET`) |
| Any authenticated role | `/api/history` (results scoped to the caller), `/api/programs` (read only) |
| `ADMIN` | `/admin/*`, `/presentation/*`, `/api/admin/*` |
| `PRODUCTION` or `ADMIN` | `/production/*`, `/api/production/*` |
| `REGISTRATION` or `ADMIN` | `/registration/*`, `/api/registration/*` |
| `EXHIBITOR` | `/api/vote` |
| `EXHIBITOR` or `ADMIN` | `/exhibitor/*` (`ADMIN` gets the tallies without the scanner), `/api/exhibitor/*` |
| `EXHIBITOR`, `PRODUCTION`, or `ADMIN` | `/api/booths` |

### 4.2 Identity and booth binding

- Never trust `userId`, `role`, or `boothId` from request bodies, query strings, or headers. Derive identity from `getVerifiedSessionClaims()` and re-check live account state with `getCurrentUser()` before database work.
- For `EXHIBITOR` sessions, `session.boothId` is authoritative: endpoints either ignore a client `boothId` or reject a mismatch with `403 FORBIDDEN_BOOTH_MISMATCH`. Only `ADMIN` and `PRODUCTION` (`/api/booths`, read only) may target an explicit, validated `boothId`.
- An exhibitor may record votes and view tallies only for its own booth. No other role records votes: `ADMIN` changes them only by voiding or restoring a card (section 2).
- Only `ADMIN` removes a booth account (`DELETE /api/admin/booths/members`). The booth's oldest account (the lead shown in the booth form), staff accounts and other booths' accounts are refused. The user row is deleted with its audit entry in one transaction, which ends the session on its next request; vote rows keep the old ID and stay counted. Removal, and a booth form save that changes the account, both stage `buildUserClaimOperation(user)`, so an account cannot be removed and moved to another booth at once.
- Only `ADMIN` changes a booth account's sign-in email (`PATCH /api/admin/booths/members`), the lead's included. Staff accounts, other booths' accounts and an email already in use are refused. Only the email changes: the account keeps its ID, password and votes, and the row change ends its session. It stages `buildUserClaimOperation(user)` too, and its audit entry keeps the old and the new email.

### 4.3 Database permissions and Realtime exposure

- Every `itech2027-core` table keeps empty permissions (`[]`): server API key access only, no `Role.any()` or `Role.users()`.
- Tables in `itech2027-db` carry `read("any")`, so **anything written there is readable by anyone who has the public project ID**. Write only sanitized, minimal payloads, and never write secrets, personal data, password hashes, signatures, or PINs there.
- Exhibitor-scoped routes must not return global standings or other booths' counts. Do not add new competitor data to Realtime payloads. The existing broadcast design conflicts with this goal; see [OI-1](../README.md#open-issues) before changing it in either direction.

## 5. Input validation and resource limits

- Validate every external input (JSON via `readBoundedJson`, `FormData`, route params, query strings, headers, scanned QR strings) with a strict Zod schema at the entry point, before business logic.
- Validate Appwrite row IDs with `^[a-zA-Z0-9_.-]{1,64}$`. Do not assume IDs are UUIDs: `ID.unique()` does not produce UUIDs.
- Never pass raw request objects into `createRow`, `createRows`, or `updateRow`; map validated fields into typed payloads (mass-assignment defense).
- Build filters only with `Query.*` helpers; never interpolate untrusted strings into query expressions.
- Bound payload sizes (`readBoundedJson`) and batch sizes (`MAX_BATCH_CARDS`), and rate limit login, card validation, registration binds, batch generation, and scan routes (per session and per booth on `/api/vote`).
- The rate limiter (`src/lib/security/rate-limiter.ts`) is in memory: limits are per server instance and reset on restart or rescale. Treat it as best-effort throttling; it never replaces signature checks, atomic transactions, or adaptive password hashing.

## 6. Sessions, headers, and secrets

- Session cookies are HMAC-SHA256 signed, `HttpOnly`, `SameSite=Lax` or `Strict`, `Path=/`, and `Secure` in production. Every request checks `expiresAt`, and live checks compare `accountVersion` with the user row so password resets and booth reassignments revoke old sessions.
- Login uses `bcryptjs` and returns a generic failure message so usernames cannot be enumerated.
- `next.config.ts` sends `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, and `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`. The only framing exception is `/api/production/files/[filename]` (`SAMEORIGIN` plus `frame-ancestors 'self'`) for the in-app PDF preview. `X-XSS-Protection` is a legacy header; see [OI-4](../README.md#open-issues).
- Never expose `EVENT_HMAC_SECRET`, `NEXTAUTH_SECRET`, `APPWRITE_API_KEY`, or `KEEP_WARM_SECRET` through `NEXT_PUBLIC_*` variables. Never return password hashes, secrets, stack traces, or raw database errors in responses or logs.
- Record security-relevant state changes with `recordAuditLog` (`src/lib/audit/log.ts`).

## 7. Approval boundaries

**Require explicit human approval before:**

- Modifying cryptographic signing algorithms, token formats, or secret handling.
- Altering RBAC role permissions, the route matrix above, or any TablesDB or Storage permission.
- Dropping database indexes, columns, or tables.
- Introducing unauthenticated mutation endpoints.

**Never:**

- Trust client-supplied `userId`, `role`, or unauthorized `boothId` values.
- Perform check-then-act mutations outside a TablesDB transaction.
- Grant client read or write permissions on `itech2027-core` tables.
- Swallow errors silently on security paths, or expose secrets or raw error details to clients.
