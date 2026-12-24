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

Import from this module instead of creating `Client` instances in routes. It also exports the table IDs, status enums, row types, and error classifiers; read the file for signatures.

- **`runTablesDbTransaction(work)`**: create, commit, best-effort rollback, and jittered retry on `409 transaction_conflict`.
- **`stageOperations(tx, operations)`**: stages every write of a state change in one request and rejects more than 1,000 rows. Use it instead of awaiting `createRow` and `updateRow` one by one. A `bulkUpdate` counts as one row, so bound its ID list yourself.
- **`readEventConfigRow(tablesDB, databaseId)`**: the event configuration, always live. Never cache it on a mutation path.
- **`listAllRows(tableId, queries, databaseId)`**: cursor pagination; a plain `listRows` returns only 25 rows. Pass `total: false` to `listRows` when the count is unused.
- **`deriveTallyRowId(boothId, awardId)`**: deterministic tally row ID within the 36-character limit.

**Cached reads (`src/lib/cache/reference-data.ts`).** Booths, awards, and programs rarely change, so display paths read them from here: `readPublicCatalog()` in public pages, `getAwardsCached()` in Route Handlers. Call `invalidateReferenceData()` after committing a change to any of them. Vote and bind preconditions always read live rows.

Sequence numbers: `incrementRowColumn` on `sequence_counters` (row `pdf_batch_number`, column `value`) with a create-on-404 fallback, as in `src/lib/pdf/local-generator.ts` and `functions/generate-bingo-pdf/src/main.js`.

## 3. Server broadcasts, Storage, and triggers (`src/lib/appwrite/server.ts`)

`getServerClient()` is private; call the exported helpers.

- **Broadcasts to `itech2027-db`:** `broadcastVoteEvent`, `broadcastBatchEvent`, `broadcastRegistrationEvent`, `broadcastCardActivationEvent`, `broadcastSystemConfigEvent`, `broadcastAuditEvent`. Each validates against `src/lib/appwrite/schemas.ts` and only warns on failure, so a broadcast never undoes a committed transaction. Because failures are quiet, check server logs for `Broadcast Fallback` warnings when testing a schema change. After a vote or bind commits, call them with `void` so the response does not wait.
- **Storage:** `uploadBatchPdfToAppwrite`, `downloadBatchPdfFromAppwrite` (`bingo-cards-pdf`); `uploadBoothLogoToAppwrite` (null only when Appwrite is not configured, throws when storage refuses or fails; the upload route accepts PNG and JPEG content only and writes to local disk only outside production), `getBoothLogoPreviewUrl` (WebP preview URL), `downloadBoothLogoFromAppwrite` (3 MB and 5 s guard, raw buffer for PDFKit) (`booth-logos`).
- **Function triggers:** `triggerAppwritePdfGeneration(batchPayload)`. `triggerLeaderboardSnapshot()` has no callers and must not be added back to the vote path.
- **Config check:** `isAppwriteServerConfigured()`. Table ID variables accept `APPWRITE_*_TABLE_ID` with legacy `APPWRITE_*_COLLECTION_ID` fallbacks.

## 4. Browser Realtime (`src/lib/appwrite/client.ts`)

Browsers use only `NEXT_PUBLIC_APPWRITE_*` variables.

1. **Strip metadata before parsing.** Run `stripAppwriteDocumentMetadata(response.payload)` before `Schema.safeParse(...)`; the `.strict()` schemas reject Appwrite `$*` fields.
2. **Reuse the multiplexer.** `subscribeTo*` helpers share channels built with `Channel.tablesdb(databaseId).table(tableId).row().toString()` and close them after `UNSUBSCRIBE_DEFER_MS` to avoid StrictMode reconnect churn. Screens that show vote totals also use `subscribeToCardStatusEvents`, because voiding or restoring a card changes totals without a vote event.
3. **Always pair with polling and deduplication.** Venue Wi-Fi drops sockets silently; combine subscriptions with `createResilientPoller` and `createEventDeduplicator`.
4. **Treat every payload as public.** Do not add fields another tenant should not see.
5. **Filter on the server.** Pass `{ boothId }` to `subscribeToVoteEvents` on booth screens so a scanner receives only its own votes. This narrows delivery, not access: the rows stay public ([OI-1](../../README.md#open-issues)).
6. **Coalesce refetches.** Wrap Realtime-driven refetches in `createTrailingThrottle` so a burst of votes becomes one request, and call its `cancel()` on unmount.

The booth scanner effect in `src/components/exhibitor/mobile-scanner.tsx` is the reference example: a server-filtered subscription, a throttled refetch, a slow fallback poll, and full cleanup on unmount.

## 5. Functions and schedules

| Function | Trigger |
|---|---|
| `generate-bingo-pdf` | Invoked by `triggerAppwritePdfGeneration`. Renders without booth logos, unlike `src/lib/pdf/local-generator.ts`. |
| `compute-leaderboard-snapshot` | Manual only, with no event trigger. Writes `leaderboard_cache` row `latest-tally`, which nothing in the app reads. |
| `cleanup-idempotency-sessions` | `.github/workflows/cleanup-idempotency.yml` |
| `keep-warm-orchestrator` | `.github/workflows/keep-warm-scheduler.yml` |

`scripts/deploy-appwrite-functions.mjs` deploys code, events, and timeouts but does not set schedules; the workflow files own the schedule. Do not add Appwrite cron schedules: the plan rejects them.

## 6. Verification

`npm run test:ws` for Realtime, `npm run test:perf` for call counts and caching (no database needed), `npm run test:e2e:flow` for TablesDB mutations (local or isolated Appwrite only), and `npm run test:smoke` after `npm run deploy:functions` or `npm run deploy:site`.
