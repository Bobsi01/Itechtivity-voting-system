# Architecture and Operational Rules

## App Router boundaries

- Default to Server Components. Restrict `'use client'` to leaf components requiring state or browser/hardware APIs.
- Await `params` and `searchParams` in page and layout components.
- Use Next.js Route Handlers (`src/app/api/**/route.ts`) with Web `Request`, bounded JSON parsing (`readBoundedJson`), and Zod validation for mutations, paired with Edge Middleware checks in `src/middleware.ts` and following the [security rules](security.md).
- Resolve installed dependency versions from `package.json` and the lockfile rather than version labels in older guides.

## Pure Appwrite Cloud (Pro Tier) infrastructure

- Infrastructure is exclusively **100% Appwrite Cloud (Pro Tier)**: Appwrite Sites SSR (`itechtivity-2027-site`, `node-26`, `buildSpecification: 's-4vcpu-4gb'`, ephemeral `scopes`), Appwrite TablesDB (`node-appwrite@31.3.0` / `appwrite@29.3.1`), Storage, Functions, and Realtime WebSockets. Do not introduce Supabase/PostgreSQL or Heroku infrastructure.
- Maintain strict separation between the two Appwrite TablesDB databases:
  - **Core persistence (`itech2027-core`):** 15 tables (12 domain tables plus `booth_award_tallies`, `demographic_stats`, and `sequence_counters`), locked down with server-API-key-only permissions (`[]`).
  - **Realtime and cache (`itech2027-db`):** 4 sanitized broadcast/cache tables (`votes`, `pdf_batches`, `system_events`, and `leaderboard_cache`), subscribed by clients via `Channel.tablesdb(...)` (`REGISTRATION_EVENT`, `CARD_BATCH_ACTIVATED`, `SYSTEM_CONFIG_EVENT`, and `AUDIT_EVENT` payloads validated by `src/lib/appwrite/schemas.ts`). Preserve server-authorized tenant scope for every payload.
- Use **scalar foreign-key strings only** on `itech2027-core` tables. Never create native Appwrite relationship columns, because Appwrite TablesDB disables bulk `createRows`/`updateRows`/`deleteRows` on tables with relationship columns. Enforce application-level cascades inside `runTablesDbTransaction` (`src/lib/db/tablesdb.ts`) when deleting or voiding `TicketStub` rows for a `BingoCard`.
- Render printable 4-up A4 bingo sheets (2x2 quadrants, bounded batches of 4 to `MAX_BATCH_CARDS = 140` cards so 140 cards x 6 stubs + 140 cards + 1 batch = 981 rows stays within the 1,000 Appwrite Pro operations-per-transaction ceiling) with PDFKit vector QR paths (`renderVectorQR` at error correction level `M`) rather than raster Base64 PNG images. Reserve monotonic `batchNumber` values atomically via `sequence_counters` (`Operator.increment(1)`).
- Persist batch PDFs in the Appwrite Cloud Storage `bingo-cards-pdf` bucket and booth logos in the `booth-logos` bucket. Use `storage.getFilePreview` WebP transformations for UI logo views while keeping raw binary buffers for PDFKit rendering.
- Run background and operational automation on Appwrite Cloud Functions: `generate-bingo-pdf`, `cleanup-idempotency-sessions`, event-driven `compute-leaderboard-snapshot` triggered on `tablesdb.itech2027-core.tables.votes.rows.*.create`, and the Phase 6 `keep-warm-orchestrator`.
- **Keep-Warm Orchestrator (Event Mode):** Support toggleable Admin Event Mode scaling `itechtivity-2027-site` between `s-4vcpu-4gb` (active, with automatic shutoff via `keepWarmExpiresAt`, e.g., 10h) and `s-0.5vcpu-512mb` (idle), with `functions/keep-warm-orchestrator` pinging `GET /api/health/warm` authenticated by a timing-safe `X-Keep-Warm-Secret` header.
- Containers are stateless and ephemeral. Use in-memory streaming and Appwrite persistence; never rely on local container storage for production files.
- Verify configured memory and runtime limits against `appwrite.config.json` (or `appwrite.json`) and Appwrite Pro site settings when evaluating resource use. Older guides describe a 512MB budget with `--max-old-space-size=384`; those values are not proof of current hosting limits.
