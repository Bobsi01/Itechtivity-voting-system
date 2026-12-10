---
name: appwrite-cloud
description: >-
  Procedures and module reference for Appwrite Cloud in this repository: TablesDB queries and
  transactions, Storage (batch PDFs and booth logos), Functions and their external schedulers,
  and browser Realtime subscriptions with polling fallback. Use when querying or mutating
  TablesDB rows, uploading or downloading files, invoking functions, or subscribing to live
  updates. Do not use for QR signing or PDF layout geometry.
---

# Appwrite Cloud Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

Policy lives in [architecture 2-6](../../rules/architecture.md) and [security 4.3](../../rules/security.md#43-database-permissions-and-realtime-exposure). Tables, buckets, functions, and the site specification are defined in `appwrite.config.json`; check it rather than trusting a list in a document.

## 1. Before you write TablesDB code

1. Decide which database the data belongs in. Domain state goes in `itech2027-core`. Only data that every anonymous viewer may see goes in `itech2027-db`, because its tables are `read("any")`.
2. If the operation reads then writes, it goes inside `runTablesDbTransaction` ([security 2](../../rules/security.md#2-state-machines-and-atomic-single-redemption)).
3. Count the operations in a bulk write; keep a single transaction under 1,000.
4. Use scalar foreign-key strings; never add relationship columns.

## 2. Server data module (`src/lib/db/tablesdb.ts`)

Use these instead of creating `Client` instances in routes:

| Export | Purpose |
|---|---|
| `getTablesDB()`, `getCoreDatabaseId()` | Lazy server client from `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `APPWRITE_API_KEY`. |
| `CORE_TABLES`, `REALTIME_TABLES` | Table ID constants. |
| `CardStatus`, `StubStatus`, `BatchStatus`, `Role`, `BuyerType`, row interfaces | Typed enums and row shapes. |
| `runTablesDbTransaction(work, options)` | Create, commit, best-effort rollback, and jittered retry on `409 transaction_conflict`. |
| `listAllRows(tableId, queries, databaseId)` | Cursor pagination (`Query.limit(100)` plus `Query.cursorAfter`); the default page is only 25 rows. |
| `deriveTallyRowId(boothId, awardId)` | Deterministic 36-character tally row ID. |
| `isTransactionConflictError`, `isUniqueViolationError`, `isNotFoundError` | Error classifiers. |
| `MAX_BATCH_CARDS` | PDF batch ceiling derived from the transaction operation limit. |

Sequence numbers: `incrementRowColumn` on `sequence_counters` (row `pdf_batch_number`, column `value`) with a create-on-404 fallback, as in `src/lib/pdf/local-generator.ts` and `functions/generate-bingo-pdf/src/main.js`.

## 3. Server broadcasts, Storage, and triggers (`src/lib/appwrite/server.ts`)

`getServerClient()` is private; call the exported helpers.

- **Broadcasts to `itech2027-db`:** `broadcastVoteEvent`, `broadcastBatchEvent`, `broadcastRegistrationEvent`, `broadcastCardActivationEvent`, `broadcastSystemConfigEvent`, `broadcastAuditEvent`. Each validates against `src/lib/appwrite/schemas.ts` and only warns on failure, so a broadcast never undoes a committed transaction. Because failures are quiet, check server logs for `Broadcast Fallback` warnings when testing a schema change (see [OI-2](../../README.md#open-issues)).
- **Storage:** `uploadBatchPdfToAppwrite`, `downloadBatchPdfFromAppwrite` (`bingo-cards-pdf`); `uploadBoothLogoToAppwrite`, `getBoothLogoPreviewUrl` (WebP preview URL), `downloadBoothLogoFromAppwrite` (3 MB and 5 s guard, raw buffer for PDFKit) (`booth-logos`).
- **Function triggers:** `triggerLeaderboardSnapshot()`, `triggerAppwritePdfGeneration(batchPayload)`.
- **Config check:** `isAppwriteServerConfigured()`. Table ID variables accept `APPWRITE_*_TABLE_ID` with legacy `APPWRITE_*_COLLECTION_ID` fallbacks.

## 4. Browser Realtime (`src/lib/appwrite/client.ts`)

Browsers use only `NEXT_PUBLIC_APPWRITE_*` variables.

1. **Strip metadata before parsing.** Run `stripAppwriteDocumentMetadata(response.payload)` before `Schema.safeParse(...)`; the `.strict()` schemas reject Appwrite `$*` fields.
2. **Reuse the multiplexer.** `subscribeTo*` helpers share channels built with `Channel.tablesdb(databaseId).table(tableId).row().toString()` and close them after `UNSUBSCRIBE_DEFER_MS` to avoid StrictMode reconnect churn.
3. **Always pair with polling and deduplication.** Venue Wi-Fi drops sockets silently; combine subscriptions with `createResilientPoller` and `createEventDeduplicator`.
4. **Treat every payload as public.** Do not add fields another tenant should not see.

Exports: `getAppwriteBrowserClient`, `getBoothLogoPreviewUrl`, `stripAppwriteDocumentMetadata`, `subscribeToVoteEvents`, `subscribeToBatchEvents`, `subscribeToRegistrationEvents`, `subscribeToCardActivationEvents`, `subscribeToSystemConfigEvents`, `subscribeToAuditEvents`, `createResilientPoller`, `EventDeduplicator`, `createEventDeduplicator`.

```typescript
// Subscription plus polling fallback in a 'use client' component
useEffect(() => {

  const deduplicator = createEventDeduplicator();
  const unsubscribe = subscribeToVoteEvents((event) => {
    if (!deduplicator.shouldProcess(`${event.boothId}:${event.awardId}:${event.timestamp}`)) {
      return;
    }
    onVoteUpdate(event);
  });

  const poller = createResilientPoller(refreshLiveTallies, { initialIntervalMs: 10000 });
  poller.start();

  return () => {
    unsubscribe();
    poller.stop();
  };
}, [onVoteUpdate, refreshLiveTallies]);
```

## 5. Functions and schedules

| Function | Trigger |
|---|---|
| `generate-bingo-pdf` | Invoked by `triggerAppwritePdfGeneration`. Renders without booth logos, unlike `src/lib/pdf/local-generator.ts`. |
| `compute-leaderboard-snapshot` | Event `tablesdb.itech2027-core.tables.votes.rows.*.create` and `triggerLeaderboardSnapshot()`; writes `leaderboard_cache` row `latest-tally`. |
| `cleanup-idempotency-sessions` | `.github/workflows/cleanup-idempotency.yml` |
| `keep-warm-orchestrator` | `.github/workflows/keep-warm-scheduler.yml` |

`scripts/deploy-appwrite-functions.mjs` deploys code, events, and timeouts but does not set schedules; the workflow files own the schedule. Do not add Appwrite cron schedules: the plan rejects them.

## 6. Verification

`npm run test:ws` for Realtime, `npm run test:e2e:flow` for TablesDB mutations, and `npm run test:smoke` after `npm run deploy:functions` or `npm run deploy:site`.
