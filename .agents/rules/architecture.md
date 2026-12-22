---
trigger: glob
globs: "src/app/api/**, src/middleware.ts, src/lib/auth/**, src/lib/crypto/**, src/lib/db/**, src/lib/security/**, src/lib/appwrite/**, src/lib/audit/**, functions/**, next.config.ts, appwrite.config.json, src/lib/pdf/**, src/lib/cache/**, scripts/**, .github/workflows/**"
description: "Architecture policy: App Router boundaries, the Appwrite-only platform, the two databases, data modeling, PDFs, functions, and scheduling."
---

# Architecture and Operational Rules

This file owns architecture and infrastructure policy. Authoritative values live in [package.json](../../package.json) (versions, scripts), [appwrite.config.json](../../appwrite.config.json) (databases, tables, buckets, functions, site; `appwrite.json` is a legacy subset), and `.github/workflows/` (schedules). Do not restate their values in documents; link to them. Procedures live in the [nextjs-app-router](../skills/nextjs-app-router/SKILL.md), [appwrite-cloud](../skills/appwrite-cloud/SKILL.md), and [streaming-pdf-ticket](../skills/streaming-pdf-ticket/SKILL.md) skills.

## 1. App Router boundaries

- Default to Server Components. Mark `'use client'` only on leaf or workspace components that need state, effects, or browser and hardware APIs.
- Await `params` and `searchParams` in pages and layouts, and `context.params` in dynamic Route Handlers.
- Mutations use REST Route Handlers (`src/app/api/**/route.ts`) with Web `Request`, `readBoundedJson`, and Zod. Do not use `'use server'` Server Actions.
- The request perimeter is `src/middleware.ts`, which verifies the session cookie and enforces coarse role boundaries. It is a first gate only: every handler and page re-verifies per the [security rules](security.md#4-access-control-and-tenant-isolation). The file name is affected by a framework rename; see [OI-5](../README.md#open-issues).
- Never serialize server-only fields (password hashes, stub signatures, secrets) to Client Components; return explicit DTOs.

## 2. Platform

- Infrastructure is Appwrite Cloud Pro only: Sites SSR, TablesDB, Storage, Functions, and Realtime. Do not introduce Supabase, PostgreSQL, Prisma, Redis, Heroku, or other hosting or data services.
- Use the `node-appwrite` SDK on the server and the `appwrite` SDK in the browser. Never expose `APPWRITE_API_KEY` to the browser.
- Containers are stateless and replaceable. Durable data lives in TablesDB or Storage; local disk is only a cache.
- Judge memory and CPU limits from the current site specification in `appwrite.config.json` and Appwrite settings, not from older guides.

## 3. Two databases

| Database | Purpose | Access |
|---|---|---|
| `itech2027-core` | All domain state, locks, counters, audit, idempotency | Server API key only (`[]` permissions) |
| `itech2027-db` | Sanitized Realtime broadcasts and cache read by browsers | `read("any")`: public |

- Never let a browser read `itech2027-core`, and never store anything in `itech2027-db` that every viewer may not see ([security 4.3](security.md#43-database-permissions-and-realtime-exposure)).
- Realtime payloads are stripped of Appwrite `$*` metadata and validated against the strict Zod schemas in `src/lib/appwrite/schemas.ts` on both send and receive.
- A failed Realtime broadcast must never roll back a committed core transaction; clients pair subscriptions with polling, so broadcasts are best-effort.

## 4. Data modeling

- `itech2027-core` tables use scalar foreign-key strings only. Never add native Appwrite relationship columns: they disable bulk `createRows`, `updateRows`, and `deleteRows`. Perform cascades inside `runTablesDbTransaction`.
- Row IDs that act as uniqueness locks are deterministic (see [security 2](security.md#2-state-machines-and-atomic-single-redemption)); Appwrite `$id` values are limited to 36 characters, so derive long composite IDs by hashing rather than concatenating.
- Allocate monotonic sequence numbers (such as `batchNumber`) with `incrementRowColumn` on `sequence_counters`, never by reading a maximum and adding one.
- A single TablesDB transaction is capped at 1,000 operations on the Pro plan. Any bulk write must be sized to stay under that ceiling; this is why `MAX_BATCH_CARDS` is 140 (140 cards x 6 stubs + 140 cards + 1 batch row = 981).

## 5. Files and PDFs

- Render bingo sheets as vector PDFs (PDFKit, QR modules drawn as vector rectangles); never embed raster Base64 QR images.
- Persist batch PDFs in the `bingo-cards-pdf` bucket and booth logos in `booth-logos`. Serve logos to the UI as WebP previews; give PDFKit the raw image buffers.
- Generate and upload in memory; outside development, a batch is not complete until its PDF is durably stored.

## 6. Functions and scheduling

- Background work runs as Appwrite Functions in `functions/` (see `appwrite.config.json` for the list, runtimes, and event triggers).
- Appwrite native cron schedules are not available on the current plan. Periodic functions are triggered by GitHub Actions workflows in `.github/workflows/`, and those workflow files are the source of truth for schedules. See [OI-3](../README.md#open-issues) for stale schedule values in the manifest.
- `keep-warm-orchestrator` scales the site between an event-mode specification and an idle specification with an automatic expiry; its health ping uses the secret-gated `/api/health/warm` route.
