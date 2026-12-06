---
name: appwrite-cloud
description: >-
  Procedures for integrating Appwrite Cloud Pro: TablesDB (core `itech2027-core` persistence and
  `itech2027-db` Realtime/cache), Storage (PDF exports and booth logos with `getFilePreview` WebP
  transformations), Cloud Functions (`generate-bingo-pdf`, `compute-leaderboard-snapshot`,
  `cleanup-idempotency-sessions`, `keep-warm-orchestrator`), and Realtime WebSockets (`Channel.tablesdb`). Use when querying or
  mutating TablesDB rows, uploading/downloading PDFs or logos, invoking functions, or subscribing
  to real-time updates in Next.js. Do not use for QR cryptographic signing or PDF layout geometry.
---

# Appwrite Cloud Pro: TablesDB, Storage, Functions & Realtime Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. SDK Boundaries & Two-Database Isolation

Follow [.agents/rules/architecture.md](../../rules/architecture.md) and resolve SDK versions from `package.json` (`node-appwrite` on server, `appwrite` in browser; import `InputFile` from `'node-appwrite/file'`).

* **Core Persistence (`itech2027-core`, 16 tables in `appwrite.config.json`):**
  - 13 domain/lock tables: `event_config`, `academic_programs`, `awards`, `booths`, `users`, `registration_transactions`, `bingo_cards`, `card_activations`, `ticket_stubs`, `votes`, `idempotency_logs`, `pdf_batches`, `audit_logs`.
  - 3 aggregate/counter tables: `booth_award_tallies`, `demographic_stats`, `sequence_counters`.
  - Every core table enforces server-API-key-only permissions (`[]`) and **scalar FK strings only** (no native Appwrite relationship columns, preserving bulk `createRows`/`updateRows`/`deleteRows`). Enforce cascades inside `runTablesDbTransaction`.
* **Realtime & Cache (`itech2027-db`, 4 sanitized tables):**
  - `votes`, `pdf_batches`, `system_events` (multiplexed by `eventType`: `REGISTRATION_EVENT`, `SYSTEM_CONFIG_EVENT`, `AUDIT_EVENT`; `CARD_BATCH_ACTIVATED` is retained for legacy test compatibility), and `leaderboard_cache` (`latest-tally`).
  - Isolates browser Realtime streams from `itech2027-core` so exhibitors never receive competitor tallies.
* **Strict Payload Contracts (`src/lib/appwrite/schemas.ts`):** Validate server broadcasts and client subscriptions against `.strict()` Zod schemas (`VoteBroadcastSchema`, `BatchBroadcastSchema`, `RegistrationBroadcastSchema`, `CardBatchActivatedBroadcastSchema`, `SystemConfigBroadcastSchema`, `AuditBroadcastSchema`).

---

## 2. Core TablesDB Module (`src/lib/db/tablesdb.ts`)

Use the shared singleton and transaction utilities in `src/lib/db/tablesdb.ts` rather than creating ad-hoc `Client` instances in routes:

* `CORE_TABLES`, `REALTIME_TABLES`, `MAX_BATCH_CARDS` (`140`), and typed enums/row interfaces (`Role`, `BuyerType`, `CardStatus`, `StubStatus`, `BatchStatus`).
* `getTablesDB()` & `getCoreDatabaseId()` — lazy server-side `TablesDB` client using `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, and `APPWRITE_API_KEY`.
* `runTablesDbTransaction(work, options)` — wraps `createTransaction`, `updateTransaction({ commit: true })`, best-effort `rollback` on error, and bounded jittered retry on `isTransactionConflictError` (`409 transaction_conflict`).
* `listAllRows(tableId, queries, databaseId)` — cursor-paginated fetch (`Query.limit(100)` + `Query.cursorAfter`) that avoids the default 25-row TablesDB page cap.
* `deriveTallyRowId(boothId, awardId)` — deterministic 36-char SHA-256 hex row ID for `booth_award_tallies`.
* `isTransactionConflictError`, `isUniqueViolationError`, `isNotFoundError`.

### Sequences & Transaction Ceiling
* **Monotonic `batchNumber`:** Atomically increment `sequence_counters` via `tablesDB.incrementRowColumn({ databaseId, tableId: 'sequence_counters', rowId: 'pdf_batch_number', column: 'value', value: 1 })` with a 404 lazy-create fallback (`src/lib/pdf/local-generator.ts`, `functions/generate-bingo-pdf/src/main.js`). Do not rely on `Operator.increment(1)`.
* **Batch Ceiling (`MAX_BATCH_CARDS = 140`):** 140 cards x 6 stubs + 140 cards + 1 batch = 981 rows <= 1,000 Appwrite Pro operations/tx limit.

---

## 3. Server Broadcasts, Storage & Functions (`src/lib/appwrite/server.ts`)

`getServerClient()` inside `src/lib/appwrite/server.ts` is **private**. Call only the exported helpers below (all non-critical Realtime broadcasts swallow/warn on failure so a broadcast hiccup never rolls back a committed `itech2027-core` transaction; table ID env vars support both `APPWRITE_*_TABLE_ID` and legacy `APPWRITE_*_COLLECTION_ID` fallbacks):

* **Config check:** `isAppwriteServerConfigured()`.
* **Realtime broadcasts (`itech2027-db`):** `broadcastVoteEvent`, `broadcastBatchEvent`, `broadcastRegistrationEvent`, `broadcastCardActivationEvent`, `broadcastSystemConfigEvent`, `broadcastAuditEvent`.
* **Storage buckets:**
  - `bingo-cards-pdf` (`APPWRITE_STORAGE_BUCKET_ID`): `uploadBatchPdfToAppwrite(buffer, fileName)`, `downloadBatchPdfFromAppwrite(fileId)`. Production callers must require durable upload persistence outside dev.
  - `booth-logos` (`APPWRITE_BOOTH_LOGOS_BUCKET_ID`): `uploadBoothLogoToAppwrite`, `getBoothLogoPreviewUrl` (builds the `/storage/buckets/.../files/.../preview?output=webp` URL on the server; `src/lib/appwrite/client.ts` calls `storage.getFilePreview` with `ImageFormat.Webp` in browsers), and `downloadBoothLogoFromAppwrite` (3 MB bounded stream guard, 5s timeout for raw PNG/JPEG buffers needed by PDFKit).
* **Function triggers:** `triggerLeaderboardSnapshot()`, `triggerAppwritePdfGeneration(batchPayload)`.

### Cloud Functions & External Cron Orchestration (`appwrite.config.json` & `.github/workflows/`)
Appwrite native function cron schedules are disallowed on the active project plan (`scripts/deploy-appwrite-functions.mjs`), so periodic functions are triggered externally via GitHub Actions:
* `generate-bingo-pdf` (`functions/generate-bingo-pdf/src/main.js`): Async PDF generation and `bingo-cards-pdf` upload.
* `compute-leaderboard-snapshot` (`functions/compute-leaderboard-snapshot/src/main.js`): Triggered by `tablesdb.itech2027-core.tables.votes.rows.*.create` and async `triggerLeaderboardSnapshot()`, upserting `itech2027-db.leaderboard_cache` (`latest-tally`).
* `cleanup-idempotency-sessions` (`functions/cleanup-idempotency-sessions/src/main.js`): Purges expired `idempotency_logs`; scheduled every 6 hours via `.github/workflows/cleanup-idempotency.yml`.
* `keep-warm-orchestrator` (`functions/keep-warm-orchestrator/src/main.js`): Manages toggleable Admin Event Mode scaling `itechtivity-2027-site` between `s-4vcpu-4gb` (active, auto-shutoff via `keepWarmExpiresAt`) and `s-0.5vcpu-512mb` (idle), pinging `GET /api/health/warm` with timing-safe `X-Keep-Warm-Secret`; scheduled every 5 minutes via `.github/workflows/keep-warm-scheduler.yml`.

---

## 4. Browser Realtime WebSockets & Resilient Polling (`src/lib/appwrite/client.ts`)

Never expose `APPWRITE_API_KEY` to browsers; use `NEXT_PUBLIC_APPWRITE_*` variables only.

### Mandatory Browser Realtime Rules
1. **Always strip Appwrite `$*` metadata before `.strict()` Zod parsing:** Every Realtime payload includes `$id`, `$sequence`, `$createdAt`, `$updatedAt`, `$permissions`, `$databaseId`, `$tableId`. Always run `stripAppwriteDocumentMetadata(response.payload)` before calling `Schema.safeParse(...)` or validation will fail on every live event.
2. **Use stringified `Channel.tablesdb(...)` keys & multiplexed subscriptions:** `src/lib/appwrite/client.ts` builds channel strings via `Channel.tablesdb(databaseId).table(tableId).row().toString()` and multiplexes listeners through an internal `subscribeToChannel` with a `150ms` deferred close (`UNSUBSCRIBE_DEFER_MS`) to prevent React StrictMode WebSocket churn.
3. **Pair WebSockets with polling & deduplication:** Exhibition Wi-Fi drops connections silently. Always combine `subscribeTo*` helpers with `createResilientPoller` and `EventDeduplicator` / `createEventDeduplicator`.

### Authoritative Exports (`src/lib/appwrite/client.ts`)
* `getAppwriteBrowserClient()`, `getBoothLogoPreviewUrl(...)`, `stripAppwriteDocumentMetadata(raw)`
* `subscribeToVoteEvents`, `subscribeToBatchEvents`, `subscribeToRegistrationEvents`, `subscribeToCardActivationEvents`, `subscribeToSystemConfigEvents`, `subscribeToAuditEvents`
* `createResilientPoller`, `EventDeduplicator`, `createEventDeduplicator`

```typescript
// Canonical browser subscription + resilient polling usage in a 'use client' component
useEffect(() => {

  const deduplicator = createEventDeduplicator();
  const unsubscribe = subscribeToVoteEvents((event) => {
    if (!deduplicator.shouldProcess(`${event.boothId}:${event.awardId}:${event.timestamp}`)) {
      return;
    }
    onVoteUpdate(event);
  });

  const poller = createResilientPoller(refreshLiveTallies, {
    initialIntervalMs: 10000,
  });
  poller.start();

  return () => {
    unsubscribe();
    poller.stop();
  };
}, [onVoteUpdate, refreshLiveTallies]);
```

---

## 5. Verification
Run `npm run test:ws` for Realtime/WebSocket changes, `npm run test:e2e:flow` for TablesDB mutations, and `npm run test:smoke` after deploying to Appwrite Sites (`npm run deploy:functions`, `npm run deploy:site`).
