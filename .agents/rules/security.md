# Security & Anti-Fraud Governance Rules

## 1. Cryptographic Invariants & Timing-Safe Verification
* **HMAC-SHA256 Token Verification:** All QR stub payloads must be verified in memory using the server-side `EVENT_HMAC_SECRET`, and all session cookies (`itech2027_session`) must be verified in memory using `NEXTAUTH_SECRET`, *before* initiating any database operations.
* **Buffer Length Guard on `timingSafeEqual`:** Never call `crypto.timingSafeEqual` without first verifying `expectedBuf.byteLength === signatureBuf.byteLength`. Failing to check buffer length causes a fatal Node.js runtime `TypeError` on mismatched input and creates denial-of-service vectors.
* **High Entropy & Zero Sequential Predictability:** Never use sequential IDs (e.g. `1, 2, 3`) for cards, stubs, or security tokens. All serials and nonces must use cryptographically secure random identifiers (`crypto.randomBytes`, `crypto.randomUUID`, or `nanoid`).

## 2. Single-Redemption & Atomic Concurrency (Anti-Race Condition)
* **Ticket Lifecycle:** Tickets only transition `INACTIVE -> ACTIVATED -> REDEEMED`. A ticket stub can only be redeemed if its status is strictly `ACTIVATED` and its parent `bingo_cards` row is strictly `ACTIVATED`. Unactivated (`INACTIVE`) or already used (`REDEEMED`) stubs must be rejected immediately.
* **TablesDB OCC Interactive Transactions (`runTablesDbTransaction`):** Never perform unprotected read-then-write mutations outside an atomic transaction. All vote redemptions must execute through the shared `runTablesDbTransaction` helper in `src/lib/db/tablesdb.ts` using Appwrite TablesDB Optimistic Concurrency Control (OCC) interactive transactions (`createTransaction`, staged operations, `updateTransaction({ commit: true })`, automatic `rollback` on any error, and bounded retry on `409 transaction_conflict`):
  1. Assert `event_config.isVotingOpen === true`, parent `bingo_cards.status === 'ACTIVATED'`, and target `ticket_stubs.status === 'ACTIVATED'` inside the transaction.
  2. Stage `updateRow` on `ticket_stubs` transitioning `status` to `'REDEEMED'`.
  3. Stage `createRow` on `votes` with deterministic `$id = ticketStubId`.
  4. Stage `incrementRowColumn` on `booth_award_tallies` for the resolved `(boothId, awardId)` tally row.
  5. Stage `createRow` on `audit_logs` and `idempotency_logs`, then commit atomically.
  If any assertion fails, abort and roll back immediately with a structured status (`403`, `404`, `409`, or `400`).
* **Database Unique Constraint Backstop:** Enforce a `UNIQUE(ticketStubId)` index and deterministic `$id = ticketStubId` on the `votes` table in `itech2027-core` as an unbreachable database-level backstop against concurrent double-spend race conditions.

## 3. Idempotency & Replay Attack Defense
* Every vote and scan mutation endpoint must require and validate a bounded `Idempotency-Key` header (`^[a-zA-Z0-9:._-]+$`, 8-128 chars), scoped server-side to the booth or actor context (e.g. `${boothId}:${rawIdempotencyKey}` for voting, `reg:${session.userId}:${rawIdempotencyKey}` for registration).
* Store idempotency receipts in the `idempotency_logs` table (`itech2027-core`) with a `UNIQUE(idempotencyKey)` index and deterministic row `$id = sha256(scopedKey).slice(0, 36)`.
* Execute a pre-transaction lookup on `idempotency_logs`; if absent, stage the `idempotency_logs` insert (containing `responseStatus` and a versioned envelope with SHA-256 `requestFingerprint` and `body`) inside the **same TablesDB transaction** as the mutation.
* On a `409` duplicate-commit conflict, execute bounded retry-read conflict recovery: re-read the winning `idempotency_logs` row, verify its SHA-256 `requestFingerprint`, and return the cached response on match or HTTP `409 IDEMPOTENCY_KEY_CONFLICT` on mismatch without incrementing tallies or creating duplicate records.

## 4. Role-Based Access Control (RBAC), Table Permissions & BOLA / IDOR Defense
* **Strict Route & Action Isolation:** Protect all routes, API handlers, and edge middleware perimeters with server-side session and role validation:
  - `/admin/*`, `/presentation/*`, and `/api/admin/*` require `ADMIN` role.
  - `/production/*` and `/api/production/*` require `PRODUCTION` (or `ADMIN`) role.
  - `/registration/*` and `/api/registration/*` require `REGISTRATION` (or `ADMIN`) role.
  - `/exhibitor/*`, `/api/vote`, and `/api/exhibitor/*` require `EXHIBITOR` (or `ADMIN`) role (`/api/booths` allows `EXHIBITOR`, `PRODUCTION`, or `ADMIN`).
  - `/api/health/warm` requires a timing-safe `X-Keep-Warm-Secret` header match against `KEEP_WARM_SECRET`.
* **Server-API-Key-Only Core TablesDB Permissions:** Every table in `itech2027-core` MUST enforce empty permissions (`[]`) so that access is strictly limited to server-side `APPWRITE_API_KEY` calls (zero client `Role.any()` or `Role.users()` permissions). Keep Realtime broadcasts strictly on sanitized `itech2027-db` tables (`votes`, `pdf_batches`, `system_events`, `leaderboard_cache`) to preserve exhibitor tally isolation.
* **Zero Trust on Client-Supplied Identifiers (BOLA Prevention):** Never trust `boothId`, `userId`, or `role` from client request bodies, query strings, or headers. Always derive identity and `boothId` strictly from the verified server-side session (`getVerifiedSessionClaims()` followed by `getCurrentUser()`).
* **Tenant & Award Scope Binding:** An `EXHIBITOR` account can **only** record votes and view tallies for its assigned `boothId`, and only when the scanned stub's `awardId` matches a valid award category for that booth.
* **Exhibitor Tally Isolation:** Never expose global standings or competitor counts through exhibitor-scoped routes or WebSocket payloads.

## 5. Input Validation, Mass Assignment & Sink Isolation (OWASP Top 10 / API Security)
* **Trust Boundary Schema Validation:** Validate all external inputs (JSON bodies, `FormData`, URL parameters, query strings, headers, and scanned QR strings) at the entrypoint using strict Zod schemas before executing business logic.
* **Mass Assignment Prevention:** Never pass raw `req.json()` objects directly into TablesDB `createRow`, `createRows`, or `updateRow` calls. Explicitly map only validated, allowed fields into typed payloads.
* **Query Injection & Taint Sink Isolation:** Always construct TablesDB filters using parameterized `Query.*` helpers (`Query.equal`, `Query.limit`, `Query.orderDesc`, etc.) from `node-appwrite`. Never interpolate untrusted strings into raw query builders or unvalidated filter expressions.
* **Unrestricted Resource Consumption (Rate Limiting):** Enforce rate limiting and payload size bounds on authentication endpoints (`/api/auth/login`), batch card generation (bounded to `MAX_BATCH_CARDS = 140` cards per batch), and high-frequency scan routes to prevent brute-force and resource exhaustion under cloud and container memory ceilings.

## 6. Session Hardening, Transport Security & Secret Isolation
* **Cookie & Session Security:** Session cookies must be signed with HMAC-SHA256, verify expiration (`exp`) on every request, and enforce `HttpOnly`, `SameSite=Lax` (or `Strict`), `Path=/`, and `Secure` (in production).
* **Authentication Enumeration Defense:** Login endpoints must use constant-time or adaptive password hashing (`bcryptjs`) and return generic failure messages on invalid credentials to prevent username enumeration.
* **HTTP Defense Headers:** Enforce security headers across application responses:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(self), microphone=(), geolocation=()` (allowing camera strictly for same-origin QR scanning)
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` (in production)
* **Secret & Error Hygiene:** Never expose server-side secrets (`EVENT_HMAC_SECRET`, `NEXTAUTH_SECRET`, `APPWRITE_API_KEY`, `KEEP_WARM_SECRET`) via `NEXT_PUBLIC_*` variables. Never return password hashes, secret keys, internal stack traces, or raw database error objects in API responses or logs.

## 7. Three-Tier Defensive Execution Protocol
* **Always Do:** Verify HMAC signatures in memory before DB calls; guard buffer lengths before `crypto.timingSafeEqual`; validate all inputs with Zod; bind queries to server-verified session context; execute state transitions atomically inside Appwrite TablesDB OCC transactions; enforce `[]` permissions on `itech2027-core` tables; log security-critical state changes to `audit_logs`.
* **Require Human Approval:** Modifying cryptographic signing algorithms, altering RBAC role permissions or `itech2027-core` table permissions, dropping database indexes/tables, or introducing unauthenticated public mutation endpoints.
* **Never Do:** Trust client-supplied `boothId` or role claims; perform unprotected check-then-act mutations outside a TablesDB OCC transaction; grant client read/write permissions on `itech2027-core` tables; use sequential IDs for tickets; swallow catch blocks silently; expose secrets or raw error stacks to the client.

