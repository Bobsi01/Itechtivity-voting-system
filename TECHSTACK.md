# Itechtivity 2027 — Comprehensive Technical Stack Specification

---

## 1. Architecture Overview

The system is architected as a **unified full-stack Web Application** built with **Next.js 16 (App Router)** and **TypeScript**, deployed on **100% Appwrite Cloud (Pro Tier)**: Appwrite Sites SSR (`itechtivity-2027-site`, `node-26`, `buildSpecification: 's-4vcpu-4gb'`, ephemeral `scopes`), **Appwrite TablesDB** (`node-appwrite@31.3.0` / `appwrite@29.3.1`), **Appwrite Cloud Storage**, **Appwrite Cloud Functions**, and **Appwrite Realtime WebSockets** (`Channel.tablesdb(...)`).

```
+-----------------------------------------------------------------------------------+
|                                  CLIENT LAYER                                     |
|  Mobile Safari / Android Chrome (PWA-Ready)  |  Desktop Admin / Registration UI   |
|  - html5-qrcode / jsQR (Camera stream)       |  - Tailwind CSS + Lucide + Sonner  |
|  - Appwrite Client SDK (Channel.tablesdb)    |  - Instant audio & haptic feedback |
+-----------------------------------------------------------------------------------+
                                    |                ^ WebSockets
                        HTTPS / API |                | (Appwrite Realtime)
                                    v                |
+----------------------------------------------------+------------------------------+
|          APPLICATION & HOSTING LAYER (APPWRITE CLOUD SITES SSR — PRO)             |
|  Next.js 16 App Router (`itechtivity-2027-site`, Node.js 26, ephemeral `scopes`)  |
|  |-- Idempotency Engine (`Idempotency-Key` + `idempotency_logs` OCC receipts)     |
|  |-- Bounded Route Handlers (`/api/vote`, `/api/registration/*`, `/api/admin/*`)  |
|  |-- Crypto Engine (HMAC-SHA256 Token Signer / Verifier)                          |
|  |-- Appwrite Server SDK (`node-appwrite@31.3.0`: TablesDB, Storage, Functions)   |
|  +-- Keep-Warm Health Probe (`GET /api/health/warm`, `X-Keep-Warm-Secret`)        |
|                                                                                   |
|  Appwrite Cloud Functions (Background Jobs & Event-Driven Automation)             |
|  |-- `generate-bingo-pdf` (Vector A4 PDF ticket generator -> Storage)             |
|  |-- `compute-leaderboard-snapshot` (manual only; no event trigger)               |
|  |-- `cleanup-idempotency-sessions` (Scheduled maintenance)                       |
|  +-- `keep-warm-orchestrator` (Phase 6 Event Mode scaling & warm pings)           |
+-----------------------------------------------------------------------------------+
             | Server API Key (`[]` perms)                    | Storage & Realtime
             v                                                v
+----------------------------------------+   +--------------------------------------+
|    APPWRITE TABLESDB (CORE DATA)       |   |  APPWRITE REALTIME, CACHE & STORAGE  |
|  Database: `itech2027-core` (15 tables)|   |  Database: `itech2027-db` (4 tables) |
|  - 12 domain tables                    |   |  - `votes`, `pdf_batches`,           |
|  - `booth_award_tallies`               |   |    `system_events`,                  |
|  - `demographic_stats`                 |   |    `leaderboard_cache`               |
|  - `sequence_counters`                 |   |  Storage Buckets:                    |
|  - OCC interactive transactions        |   |  - `bingo-cards-pdf` (print sheets)  |
|  - Scalar FK strings only (bulk ops)   |   |  - `booth-logos` (`getFilePreview`)  |
+----------------------------------------+   +--------------------------------------+
```

---

## 2. Core Runtime, Language & Framework

* **Node.js (`node-26` / `>=26.0.0`):** Active runtime for Appwrite Sites SSR and local development with native `node:crypto` support.
* **TypeScript (per [package.json](package.json)):** End-to-end static typing across frontend views, route handlers, Zod schemas, and TablesDB row models.
* **Next.js 16 App Router (`next` in [package.json](package.json)):** Full-stack server-rendered framework with React Server Components (RSC), Edge Middleware (`src/middleware.ts`), and bounded Web `Request` Route Handlers.
* **Package Manager (`npm`):** Deterministic dependency resolution via `package-lock.json`. Always resolve exact installed versions from [package.json](package.json) and the lockfile.

---

## 3. Frontend Layer & UI Design System

* **CSS Framework (`tailwindcss` v4 + `@tailwindcss/postcss`):** Mobile-first utility styling (360px-430px unprefixed base), dynamic viewport heights (`dvh`), safe-area insets, and print styles.
* **Icons (`lucide-react`):** Monochrome vector icons without chromatic background patches or emojis.
* **Schema Validation (`zod`):** Declarative type-safe validation for API request payloads, headers, scanned QR strings, and Realtime event contracts.
* **Toast Notifications (`sonner`):** Instant visual feedback on ticket scan success, duplicate rejection, or activation updates.
* **PDF Preview (`pdfjs-dist`):** Client-side PDF sheet inspection for Production print verification.

---

## 4. Mobile QR Scanner Engine & Camera Integration

* **Scanner Engine (`html5-qrcode` + `jsqr`):**
  * Cross-platform browser camera access (iOS Safari and Android Chrome).
  * Automatic back/environment camera selection (`facingMode: "environment"`).
  * Native torch/flashlight toggle support for dim venue lighting.
  * Fallback to file/image scanning and manual `<stubSerial>.<8-char-PIN>` entry.
  * `jsqr` loads on first use (camera start or first image decode) rather than with the page.
* **Sound Feedback (Web Audio API):** Synthesized auditory confirmation beep on accepted vote and distinct warning tone on duplicate or invalid stub.
* **Vibration Feedback (`navigator.vibrate()`):** Haptic pulse on mobile devices to confirm scans without staring at the screen.

---

## 5. PDF Generation & Ticket Printing Engine

Printing 1,000+ high-resolution Bingo Cards with 7 vector QR codes each (1 Master + 6 Stubs) requires bounded memory and single-transaction persistence.

* **PDF Engine (`pdfkit` + `qrcode`):**
  * Pure JavaScript vector drawing (`renderVectorQR` at error correction level `M`) with zero headless-browser overhead.
  * Streams binary PDF chunks directly into memory buffers and Appwrite Cloud Storage without relying on ephemeral container disk storage.
* **Rejected Solution (`puppeteer` / headless Chrome):** Avoid in production serverless execution due to 400MB+ RAM overhead and container OOM risk.
* **Bounded Batch Ceiling (`MAX_BATCH_CARDS = 140`):** Batches are bounded to multiples of 4 between 4 and **140 cards** per `pdf_batches` row (140 cards x 6 stubs + 140 cards + 1 batch = **981 rows <= 1,000** Appwrite Pro operations-per-transaction limit). Monotonic `batchNumber` values are reserved atomically using `sequence_counters` (`Operator.increment(1)`).

---

## 6. Database & Persistence Layer (Appwrite TablesDB — Pro Tier)

* **SDKs:** Server-side `node-appwrite@31.3.0` (`TablesDB`, `Query`, `Operator`, `ID`) and client-side `appwrite@29.3.1` (`Client`, `Realtime`, `Channel`, `Storage`).
* **Two-Database Isolation Architecture:**
  * **`itech2027-core` (15 tables, server-API-key-only `[]` permissions):** Stores all authoritative domain data (12 domain tables: `users`, `booths`, `awards`, `event_config`, `pdf_batches`, `bingo_cards`, `ticket_stubs`, `votes`, `registrations`, `idempotency_logs`, `audit_logs`, `version_updates` — plus 3 materialized/operational tables: `booth_award_tallies`, `demographic_stats`, `sequence_counters`). Zero client `Role.any()` or `Role.users()` permissions are allowed.
  * **`itech2027-db` (4 sanitized Realtime/cache tables):** `votes`, `pdf_batches`, `system_events`, and `leaderboard_cache`. Isolates public/client WebSocket streams from core authoritative tables and enforces exhibitor tally isolation.
* **Scalar Foreign-Key Strings Only (No Native Relationship Columns):** All foreign keys in `itech2027-core` are stored as indexed scalar strings. Native Appwrite relationship columns are intentionally omitted because Appwrite TablesDB disables bulk `createRows`/`updateRows`/`deleteRows` on tables with relationship columns. Cascading deletes/voids (such as removing or voiding `ticket_stubs` for a `bingo_cards` row) are enforced at the application layer inside TablesDB transactions.
* **Optimistic Concurrency Control (OCC) Interactive Transactions (`runTablesDbTransaction`):** All multi-step mutations execute through `runTablesDbTransaction` (`src/lib/db/tablesdb.ts`), wrapping `tablesDB.createTransaction()`, staged row operations, `tablesDB.updateTransaction({ transactionId, commit: true })`, automatic `rollback` on failure, and bounded retry on `409 transaction_conflict`.

---

## 7. Authentication, Security & Cryptography

* **User Authentication (HMAC-Signed Session Cookies + Live Revalidation):** Email + Password credentials verified with `bcryptjs`, issuing stateless `HttpOnly` HMAC-SHA256 `itech2027_session` cookies checked by `src/middleware.ts` and revalidated against `itech2027-core` (`users.accountVersion`, `role`, `boothId`) via `getCurrentUser()`.
* **Role-Based Guards (`src/middleware.ts`):** Strict URL isolation:
  * `/admin/*`, `/presentation/*`, `/api/admin/*` -> `ADMIN`
  * `/production/*`, `/api/production/*` -> `PRODUCTION` or `ADMIN`
  * `/registration/*`, `/api/registration/*` -> `REGISTRATION` or `ADMIN`
  * `/api/vote` -> `EXHIBITOR`
  * `/exhibitor/*`, `/api/exhibitor/*` -> `EXHIBITOR` or `ADMIN`
  * `/api/health/warm` -> timing-safe `X-Keep-Warm-Secret` header match
* **QR Code Cryptography (Native `node:crypto` HMAC-SHA256):** Each stub QR encodes a signed 24-char base64url HMAC-SHA256 token and an 8-char hex fallback PIN. Verified in memory with buffer-length-guarded `crypto.timingSafeEqual` before any database call.
* **Security Headers (`next.config.ts`):** Enforces `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(self), microphone=(), geolocation=()`.

### 7.1 Idempotency & Single-Redemption Guarantee Protocol

To guarantee that tickets are strictly **single-use** and resilient to flaky venue Wi-Fi retries, the system implements a 3-layer protection protocol on Appwrite TablesDB:

```
[Mobile Scanner]
       | Scans Stub (Generates client-side UUID nonce)
       | Dispatches POST /api/vote with Header:
       | `Idempotency-Key: <client-nonce>` (scoped server-side to `${boothId}:${key}`)
       v
[Next.js Server: /api/vote]
       |
       |-- Step 1: In-Memory Crypto Check (HMAC-SHA256)
       |   Verifies signature via timingSafeEqual (<0.01ms). Invalid -> 400 immediately.
       |
       |-- Step 2: Pre-Transaction Idempotency Lookup (`idempotency_logs`)
       |   Deterministic `$id = sha256(scopedKey).slice(0, 36)` + `UNIQUE(idempotencyKey)`.
       |   If found: verify SHA-256 `requestFingerprint`.
       |     - Match    -> Return cached response without mutating tallies.
       |     - Mismatch -> Return 409 IDEMPOTENCY_KEY_CONFLICT.
       |
       +-- Step 3: TablesDB OCC Interactive Transaction
           1. `createTransaction()` (bounded retry on `409 transaction_conflict`).
           2. Assert inside tx: `event_config.isVotingOpen === true`,
              `bingo_cards.status === 'ACTIVATED'`, `ticket_stubs.status === 'ACTIVATED'`.
           3. Stage `updateRow(ticket_stubs -> status: 'REDEEMED')`.
           4. Stage `createRow(votes)` with deterministic `$id = ticketStubId`
              and `UNIQUE(ticketStubId)` index backstop.
           5. Stage `incrementRowColumn(booth_award_tallies, 'voteCount', 1)`.
           6. Stage `createRow(audit_logs)` and `createRow(idempotency_logs)`.
           7. `updateTransaction({ transactionId, commit: true })` (auto `rollback` on error).
              - On 409 duplicate idempotency commit: re-read winning `idempotency_logs`
                row, verify `requestFingerprint`, return cached response or 409 conflict.
           8. Broadcast sanitized event to `itech2027-db.votes` (`Channel.tablesdb`).
```

---

## 8. Cloud Storage, Realtime WebSockets & Cloud Functions

* **Object Storage (Appwrite Cloud Storage):**
  * `bingo-cards-pdf`: Stores generated 4-up A4 print PDFs uploaded via `InputFile.fromBuffer` (`node-appwrite/file`). Eliminates ephemeral container disk reliance.
  * `booth-logos`: Stores booth logo assets. UI views render optimized WebP assets via `storage.getFilePreview`, while PDFKit downloads raw PNG/JPEG buffers for vector sheet embedding.
* **Realtime WebSockets (`Channel.tablesdb(...)`):**
  * Browser clients subscribe to sanitized `itech2027-db` tables (`votes`, `pdf_batches`, `system_events`, `leaderboard_cache`) using `appwrite@29.3.1` `Channel.tablesdb(...)`, paired with resilient polling and event deduplication.
  * Booth scanners pass a `boothId` query so the server sends only their booth's votes. Staff screens coalesce Realtime-driven refetches with `createTrailingThrottle` (3-5 s windows).
  * Offloads persistent WebSocket fan-out from the SSR site to Appwrite's edge network.
* **Appwrite Cloud Functions:**
  * `generate-bingo-pdf`: Asynchronous vector A4 PDF generation and Storage upload.
  * `compute-leaderboard-snapshot`: Computes leaderboard snapshots into `itech2027-db.leaderboard_cache` when executed manually. It has no event trigger: no client reads the cache, and running it on every vote cost two executions per vote. Deleting it is pending owner decision D3 in the performance plan.
  * `cleanup-idempotency-sessions`: Scheduled cleanup of expired idempotency receipts.
  * `keep-warm-orchestrator` *(Phase 6)*: Supports toggleable Admin Event Mode scaling `itechtivity-2027-site` between `s-4vcpu-4gb` (active, with automatic shutoff via `keepWarmExpiresAt`, e.g., 10h) and `s-0.5vcpu-512mb` (idle), periodically pinging `GET /api/health/warm` with a timing-safe `X-Keep-Warm-Secret` header.

---

## 9. Pure Appwrite Cloud (Pro Tier) Deployment Configuration

```
                      PURE APPWRITE CLOUD (PRO TIER) ARCHITECTURE
===================================================================================
Web Application:       Appwrite Sites SSR (`itechtivity-2027-site`, `node-26`)
Build / Active Spec:   `buildSpecification: 's-4vcpu-4gb'`, ephemeral `scopes`
Idle Spec (Off-Event): `s-0.5vcpu-512mb` (managed by `keep-warm-orchestrator`)
Core Database:         Appwrite TablesDB `itech2027-core` (15 tables, `[]` perms)
Realtime / Cache DB:   Appwrite TablesDB `itech2027-db` (4 sanitized tables)
Storage:               Appwrite Storage (`bingo-cards-pdf`, `booth-logos`)
Functions:             `generate-bingo-pdf`, `compute-leaderboard-snapshot`,
                       `cleanup-idempotency-sessions`, `keep-warm-orchestrator`
SSL / HTTPS:           Enforced TLS (required for mobile browser camera access)
===================================================================================
```

### Key Environment Variables

```env
# Application & Cryptography
NODE_ENV=production
EVENT_HMAC_SECRET=super_secret_cryptographic_signing_key_min_32_chars
NEXTAUTH_SECRET=super_secret_session_signing_key_min_32_chars
KEEP_WARM_SECRET=super_secret_keep_warm_probe_key_min_32_chars

# Appwrite Cloud Server SDK (Private — never prefix with NEXT_PUBLIC_)
APPWRITE_ENDPOINT=https://sgp.cloud.appwrite.io/v1
APPWRITE_PROJECT_ID=itechtivity-2027
APPWRITE_API_KEY=standard_appwrite_server_secret_key
APPWRITE_CORE_DATABASE_ID=itech2027-core
APPWRITE_DATABASE_ID=itech2027-db
APPWRITE_STORAGE_BUCKET_ID=bingo-cards-pdf
APPWRITE_BOOTH_LOGOS_BUCKET_ID=booth-logos
APPWRITE_SITE_ID=itechtivity-2027-site

# Appwrite Cloud Client SDK (Public — sanitized Realtime & Storage previews only)
NEXT_PUBLIC_APPWRITE_ENDPOINT=https://sgp.cloud.appwrite.io/v1
NEXT_PUBLIC_APPWRITE_PROJECT_ID=itechtivity-2027
NEXT_PUBLIC_APPWRITE_DATABASE_ID=itech2027-db

# Operational Bounds
MAX_AWARDS=6
MAX_BATCH_CARDS=140
```

---

## 10. Dependency Source of Truth

Do not maintain duplicate dependency manifests here. Always inspect [package.json](package.json) and `package-lock.json` for exact versions. Core runtime dependencies for Pure Appwrite Cloud Pro include:

* **Framework & Runtime:** `next`, `react`, `react-dom`, `typescript` (`engines.node >= 26.0.0`)
* **Appwrite SDKs:** `node-appwrite` (`31.3.0`), `appwrite` (`29.3.1`)
* **Validation & Auth:** `zod`, `bcryptjs`
* **QR & PDF Engine:** `pdfkit`, `qrcode`, `pdfjs-dist`, `html5-qrcode`, `jsqr`
* **UI & Feedback:** `tailwindcss`, `lucide-react`, `sonner`
