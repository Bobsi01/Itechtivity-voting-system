# Architecture and Operational Rules

## App Router boundaries

- Default to Server Components. Restrict `'use client'` to leaf and interactive workspace components requiring state or browser/hardware APIs.
- Await `params` and `searchParams` in page, layout, and dynamic Route Handler components.
- Use Next.js REST Route Handlers (`src/app/api/**/route.ts`) with Web `Request`, bounded JSON parsing (`readBoundedJson`), and Zod validation for mutations (do not use `'use server'` Server Actions), paired with Edge Middleware checks in `src/middleware.ts` and following the [security rules](security.md).
- Resolve installed dependency versions from `package.json` and the lockfile rather than pinning version labels in documentation or skills.

## Pure Appwrite Cloud (Pro Tier) infrastructure

- Infrastructure is exclusively **100% Appwrite Cloud (Pro Tier)**: Appwrite Sites SSR (`itechtivity-2027-site`, `node-26`, `buildSpecification: 's-4vcpu-4gb'`, scoped API access), Appwrite TablesDB (`node-appwrite` server SDK / `appwrite` browser SDK), Storage, Functions, and Realtime WebSockets. Do not introduce Supabase, PostgreSQL, Prisma, or Heroku infrastructure.
- Maintain strict separation between the two Appwrite TablesDB databases defined in `appwrite.config.json` (canonical manifest; `appwrite.json` is legacy):
  - **Core persistence (`itech2027-core`):** 16 tables (13 domain and lock tables: `event_config`, `academic_programs`, `awards`, `booths`, `users`, `registration_transactions`, `bingo_cards`, `card_activations`, `ticket_stubs`, `votes`, `idempotency_logs`, `pdf_batches`, `audit_logs`; plus 3 aggregate/counter tables: `booth_award_tallies`, `demographic_stats`, `sequence_counters`), locked down with server-API-key-only permissions (`[]`).
  - **Realtime and cache (`itech2027-db`):** 4 sanitized broadcast/cache tables (`votes`, `pdf_batches`, `system_events`, and `leaderboard_cache`), subscribed by clients via `Channel.tablesdb(...)` (`REGISTRATION_EVENT`, `SYSTEM_CONFIG_EVENT`, and `AUDIT_EVENT` active on `system_events`; `CARD_BATCH_ACTIVATED` is retained only for legacy test compatibility since batch activation was retired). Payloads are stripped of Appwrite `$*` metadata and validated by `src/lib/appwrite/schemas.ts`. Preserve server-authorized tenant scope for every payload.
- Use **scalar foreign-key strings only** on `itech2027-core` tables. Never create native Appwrite relationship columns, because Appwrite TablesDB disables bulk `createRows`/`updateRows`/`deleteRows` on tables with relationship columns. Enforce application-level cascades inside `runTablesDbTransaction` (`src/lib/db/tablesdb.ts`) when deleting or voiding `ticket_stubs` for a `bingo_cards` row.
- Render printable 4-up A4 bingo sheets (2x2 quadrants, bounded batches of 4 to `MAX_BATCH_CARDS = 140` cards so 140 cards x 6 stubs + 140 cards + 1 batch = 981 rows stays within the 1,000 Appwrite Pro operations-per-transaction ceiling) with PDFKit vector QR paths (`renderVectorQR` at error correction level `M`) rather than raster Base64 PNG images. Reserve monotonic `batchNumber` values atomically via `tablesDB.incrementRowColumn` on `sequence_counters` (`rowId: 'pdf_batch_number'`, with 404 lazy-create fallback).
- Persist batch PDFs in the Appwrite Cloud Storage `bingo-cards-pdf` bucket and booth logos in the `booth-logos` bucket. Use `storage.getFilePreview` WebP transformations for UI logo views while keeping raw binary buffers for PDFKit rendering.
- Run background and operational automation on Appwrite Cloud Functions (`node-26`):
  - `generate-bingo-pdf`: Asynchronous PDF batch generation and Storage upload.
  - `compute-leaderboard-snapshot`: Event-driven trigger on `tablesdb.itech2027-core.tables.votes.rows.*.create` (and async server trigger from `/api/vote`), upserting aggregated snapshots into `itech2027-db.leaderboard_cache` (`latest-tally`).
  - `cleanup-idempotency-sessions`: Purges expired `idempotency_logs` rows, scheduled externally every 6 hours via `.github/workflows/cleanup-idempotency.yml`.
  - `keep-warm-orchestrator`: Toggleable Admin Event Mode scaling `itechtivity-2027-site` between `s-4vcpu-4gb` (active, with automatic shutoff via `keepWarmExpiresAt`) and `s-0.5vcpu-512mb` (idle), pinging `GET /api/health/warm` authenticated by a timing-safe `X-Keep-Warm-Secret` header, scheduled externally every 5 minutes via `.github/workflows/keep-warm-scheduler.yml` (Appwrite native function cron schedules are disallowed on the active project plan).
- Containers are stateless and ephemeral. Use in-memory streaming and Appwrite persistence; never rely on local container storage as the sole durable store for production files.
- Verify configured memory and runtime limits against `appwrite.config.json` and Appwrite Pro site settings when evaluating resource use. Older guides describe a 512MB budget with `--max-old-space-size=384`; those values are not proof of current hosting limits.
