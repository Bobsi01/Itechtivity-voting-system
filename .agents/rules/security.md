# Security & Anti-Fraud Governance Rules

## 1. Cryptographic Invariants & Timing-Safe Verification
* **HMAC-SHA256 Token Verification:** All QR stub payloads must be verified in memory using the server-side `EVENT_HMAC_SECRET`, and all session cookies (`itech2027_session`) must be verified in memory using `NEXTAUTH_SECRET`, *before* initiating any database operations.
* **Buffer Length Guard on `timingSafeEqual`:** Never call `crypto.timingSafeEqual` without first verifying `expectedBuf.byteLength === signatureBuf.byteLength`. Failing to check buffer length causes a fatal Node.js runtime `TypeError` on mismatched input and creates denial-of-service vectors.
* **High Entropy & Zero Sequential Predictability:** Never use sequential IDs (e.g., `1, 2, 3`) for database row `$id`s (cards, stubs, transactions) or security nonces/tokens — generate them with cryptographically secure identifiers (`crypto.randomUUID()`, `crypto.randomBytes`, or `ID.unique()`). Human-readable printed labels (`cardSerial` `B27-B<batch>-<seq>` and `stubSerial` `<cardSerial>-S<1..6>`) must never be trusted on their own and must always be authenticated via HMAC-SHA256 signatures or PINs (`src/lib/crypto/stub-tokens.ts`).

## 2. Single-Redemption & Atomic Concurrency (Anti-Race Condition)
* **Card & Ticket Lifecycle:**
  - `bingo_cards` transition `GENERATED -> ACTIVATED` (via Registration POS bind) or `VOID` (via Admin void/restore controls in `src/app/api/admin/cards/route.ts`).
  - `ticket_stubs` transition `INACTIVE -> ACTIVATED -> REDEEMED` (or `VOID` when a card is voided). A ticket stub can only be redeemed if its status is strictly `ACTIVATED` and its parent `bingo_cards` row is strictly `ACTIVATED`. Unactivated (`INACTIVE`), voided (`VOID`), or already used (`REDEEMED`) stubs must be rejected immediately.
* **TablesDB OCC Interactive Transactions (`runTablesDbTransaction`):** Never perform unprotected read-then-write mutations outside an atomic transaction. All vote redemptions and card bindings must execute through `runTablesDbTransaction` in `src/lib/db/tablesdb.ts` using Appwrite TablesDB Optimistic Concurrency Control (OCC) interactive transactions (`createTransaction`, staged operations, `updateTransaction({ commit: true })`, automatic `rollback` on any error, and bounded retry on `409 transaction_conflict`):
  - **Vote redemption (`src/app/api/vote/route.ts`):**
    1. Assert `event_config.isVotingOpen === true` (reading rowId `'singleton'` with `Query.limit(1)` fallback), parent `bingo_cards.status === 'ACTIVATED'`, target `ticket_stubs.status === 'ACTIVATED'`, matching `stub.slotNumber`, and an active `awards` row inside the transaction.
    2. Stage `updateRow` on `ticket_stubs` transitioning `status` to `'REDEEMED'`.
    3. Stage `createRow` on `votes` with deterministic `$id = stub.$id` (and denormalized `stubSerial`, `cardSerial`, `awardTitle`, `scannedAt`).
    4. Resolve the 36-char tally row ID via `deriveTallyRowId(boothId, award.$id)` on `booth_award_tallies`, staging `incrementRowColumn` if the row exists or `createRow` (`voteCount: 1`) on first vote.
    5. Stage `audit_logs` (`recordAuditLog`) and `idempotency_logs` (`stageIdempotencyReceipt`), then commit atomically.
    If any assertion fails, abort and roll back immediately with a structured status (`403`, `404`, `409`, or `400`).
  - **Registration card binding (`src/app/api/registration/bind/route.ts`):**
    Assert `event_config.isRegistrationOpen === true`, verify all cards are `GENERATED`, insert deterministic `$id = card.$id` lock rows into `card_activations` (preventing concurrent double-binding of the same card), transition `bingo_cards` and `ticket_stubs` to `ACTIVATED`, update `demographic_stats`, and stage `audit_logs` + `idempotency_logs` atomically.
* **Database Unique Constraint Backstops:** Enforce `UNIQUE(ticketStubId)` + deterministic `$id = stub.$id` on `votes` and deterministic row primary key `$id = card.$id` on `card_activations` in `itech2027-core` as unbreachable database-level backstops against concurrent race conditions.

## 3. Idempotency & Replay Attack Defense
* Every vote and registration bind mutation endpoint must require and validate a bounded `Idempotency-Key` header via `validateIdempotencyKey` (`^[a-zA-Z0-9:._-]{8,128}$`), scoped server-side via `buildScopedIdempotencyKey` to the booth or actor context (`${boothId}:${rawIdempotencyKey}` for voting, `reg:${session.userId}:${rawIdempotencyKey}` for registration).
* Store idempotency receipts in the `idempotency_logs` table (`itech2027-core`) with a `UNIQUE(idempotencyKey)` index and deterministic row `$id = deriveIdempotencyRowId(scopedKey)` (`sha256(scopedKey).slice(0, 36)`).
* Execute a pre-transaction lookup via `readIdempotencyReceipt`; if absent, stage the `idempotency_logs` insert via `stageIdempotencyReceipt` (containing `responseStatus` and a versioned envelope with SHA-256 `requestFingerprint` and `body`) inside the **same TablesDB transaction** as the mutation.
* On a `409` duplicate-commit conflict (`isIdempotencyDuplicateCommitError`), execute bounded retry-read conflict recovery via `resolveIdempotencyConflict`: re-read the winning `idempotency_logs` row, verify its SHA-256 `requestFingerprint`, and return the cached response on match or HTTP `409 IDEMPOTENCY_KEY_CONFLICT` on mismatch without incrementing tallies or creating duplicate records.

## 4. Role-Based Access Control (RBAC), Table Permissions & BOLA / IDOR Defense
* **Strict Route & Handler Isolation:** Protect all routes, API handlers, and edge middleware perimeters (`src/middleware.ts`) with server-side session and role validation:
  - Public / secret-gated routes: `/login`, `/projects`, `/validate`, `/notifications`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/presets` (strictly `NODE_ENV === 'development'`), `/api/cards/validate` (rate-limited), and `/api/health/warm` (timing-safe `X-Keep-Warm-Secret` match against `KEEP_WARM_SECRET`).
  - Authenticated multi-role routes: `/api/history` (role-scoped per caller) and `/api/programs` (authenticated read).
  - `/admin/*`, `/presentation/*`, and `/api/admin/*` require `ADMIN` role.
  - `/production/*` and `/api/production/*` require `PRODUCTION` (or `ADMIN`) role.
  - `/registration/*` and `/api/registration/*` require `REGISTRATION` (or `ADMIN`) role.
  - `/exhibitor/*`, `/api/vote`, and `/api/exhibitor/*` require `EXHIBITOR` (or `ADMIN`) role (`/api/booths` allows `EXHIBITOR`, `PRODUCTION`, or `ADMIN`).
* **Server-API-Key-Only Core TablesDB Permissions:** Every table in `itech2027-core` (all 16 tables) MUST enforce empty permissions (`[]`) so that access is strictly limited to server-side `APPWRITE_API_KEY` calls (zero client `Role.any()` or `Role.users()` permissions). Keep Realtime broadcasts strictly on sanitized `itech2027-db` tables (`votes`, `pdf_batches`, `system_events`, `leaderboard_cache`) to preserve exhibitor tally isolation.
* **Zero Trust on Client-Supplied Identity (BOLA Prevention):**
  - Never trust `userId` or `role` from client request bodies, query strings, or headers. Always derive caller identity and role strictly from the verified server-side session (`getVerifiedSessionClaims()` followed by `getCurrentUser()`).
  - For `EXHIBITOR` accounts, `boothId` is authoritatively bound to `session.boothId`: endpoints must either ignore client-supplied `boothId` (e.g., `/api/booths`, `/api/exhibitor/*`) or assert `session.boothId === boothId` and return `403 FORBIDDEN_BOOTH_MISMATCH` on mismatch (e.g., `/api/vote`). Only `ADMIN` (on `/api/vote` and `/api/booths`) and `PRODUCTION` (read-only on `/api/booths`) may target a validated explicit Appwrite `boothId`.
* **Tenant & Award Scope Binding:** An `EXHIBITOR` account can **only** record votes and view tallies for its assigned `boothId`, and only when the scanned stub's `slotNumber` resolves to an active global award slot (`1..6`) in `awards`.
* **Exhibitor Tally Isolation:** Never expose global standings or competitor counts through exhibitor-scoped routes or WebSocket payloads.

## 5. Input Validation, Mass Assignment & Sink Isolation (OWASP Top 10 / API Security)
* **Trust Boundary Schema Validation:** Validate all external inputs (JSON bodies via `readBoundedJson`, `FormData`, URL parameters, query strings, headers, and scanned QR strings) at the entrypoint using strict Zod schemas before executing business logic. Validate Appwrite row IDs with `^[a-zA-Z0-9_.-]{1,64}$` rather than assuming UUIDs.
* **Mass Assignment Prevention:** Never pass raw `req.json()` objects directly into TablesDB `createRow`, `createRows`, or `updateRow` calls. Explicitly map only validated, allowed fields into typed payloads.
* **Query Injection & Taint Sink Isolation:** Always construct TablesDB filters using parameterized `Query.*` helpers (`Query.equal`, `Query.limit`, `Query.orderDesc`, `Query.cursorAfter`, etc.) from `node-appwrite`. Never interpolate untrusted strings into raw query builders or unvalidated filter expressions.
* **Unrestricted Resource Consumption (Rate Limiting):** Enforce rate limiting (`src/lib/security/rate-limiter.ts`) and payload size bounds (`readBoundedJson`) on authentication endpoints (`/api/auth/login`), batch card generation (bounded to `MAX_BATCH_CARDS = 140` cards per batch), registration binds, and high-frequency scan routes (both per-session input budget and per-booth budget on `/api/vote`) to prevent brute-force and resource exhaustion.

## 6. Session Hardening, Transport Security & Secret Isolation
* **Cookie & Session Security:** Session cookies (`itech2027_session`) must be signed with HMAC-SHA256, verify expiration (`expiresAt`) and live `accountVersion` (`user.$updatedAt` via `getCurrentUser()`) on every request, and enforce `HttpOnly`, `SameSite=Lax` (or `Strict`), `Path=/`, and `Secure` (in production).
* **Authentication Enumeration Defense:** Login endpoints must use constant-time or adaptive password hashing (`bcryptjs`) and return generic failure messages on invalid credentials to prevent username enumeration.
* **HTTP Defense Headers (`next.config.ts`):** Enforce security headers across application responses:
  - `Content-Security-Policy` (restricting scripts, styles, images, media/camera, frames, and Appwrite Cloud `connect-src`)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY` (with intentional `SAMEORIGIN` + `frame-ancestors 'self'` CSP override strictly on `/api/production/files/[filename]` for in-app PDF preview iframes)
  - `X-XSS-Protection: 1; mode=block`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(self), microphone=(), geolocation=()` (allowing camera strictly for same-origin QR scanning)
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
* **Secret & Error Hygiene:** Never expose server-side secrets (`EVENT_HMAC_SECRET`, `NEXTAUTH_SECRET`, `APPWRITE_API_KEY`, `KEEP_WARM_SECRET`) via `NEXT_PUBLIC_*` variables. Never return password hashes, secret keys, internal stack traces, or raw database error objects in API responses or logs.

## 7. Three-Tier Defensive Execution Protocol
* **Always Do:** Verify HMAC signatures in memory before DB calls; guard buffer lengths before `crypto.timingSafeEqual`; validate all inputs with Zod; bind queries to server-verified session context; execute state transitions atomically inside Appwrite TablesDB OCC transactions (`runTablesDbTransaction`); enforce `[]` permissions on all 16 `itech2027-core` tables; log security-critical state changes via `recordAuditLog`.
* **Require Human Approval:** Modifying cryptographic signing algorithms, altering RBAC role permissions or `itech2027-core` table permissions, dropping database indexes/tables, or introducing unauthenticated public mutation endpoints.
* **Never Do:** Trust client-supplied `userId`, `role`, or unauthorized `boothId` claims; perform unprotected check-then-act mutations outside a TablesDB OCC transaction; grant client read/write permissions on `itech2027-core` tables; use sequential IDs for tickets; swallow catch blocks silently; expose secrets or raw error stacks to the client.
