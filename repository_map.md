# Repository Map — Itechtivity 2027

## Project Overview
* **Name:** Itechtivity 2027 Voting System
* **Tech Stack:** Next.js App Router (TypeScript) + 100% Appwrite Cloud (Pro Tier: Sites SSR, TablesDB, Storage, Functions, Realtime)
* **Status:** Active Pure Appwrite Cloud Pro Architecture (see `package.json` and `appwrite.config.json` for authoritative versions and schema)

## Workspace Structure
```
c:\Workspace\Itech 2027\
├── .git/                                    # Git repository metadata
├── .github/
│   ├── pull_request_template.md             # Points-based versioning & QA verification PR checklist
│   └── workflows/
│       ├── deploy-appwrite.yml              # CI lint/typecheck/tests + Appwrite Functions & Site deploy
│       ├── keep-warm-scheduler.yml          # External 5-minute cron trigger for keep-warm-orchestrator
│       └── cleanup-idempotency.yml          # External 6-hour cron trigger for cleanup-idempotency-sessions
├── .agents/
│   ├── rules/                               # Modular governance & quality rules (authoritative policy)
│   │   ├── architecture.md                  # App Router, Appwrite Cloud Pro infrastructure, streaming & persistence
│   │   ├── security.md                      # Security, HMAC, timing attacks, OCC transactions, RBAC & headers
│   │   ├── ui-ux.md                         # UI rules: zero emojis, monochrome surfaces, mobile-first ergonomics
│   │   ├── code-craftsmanship.md            # Anti-slop, zero 'any', concrete Route Handlers, explicit errors
│   │   └── code-quality.md                  # Student-friendly naming, vertical spacing, balanced comments
│   ├── skills/                              # Modular specialized agent runbooks
│   │   ├── anti-slop/SKILL.md               # Anti-slop code/copy checks & 4-pass UI hardening gate
│   │   ├── code-quality/SKILL.md            # Code formatting mannerisms, spacing, and naming standards
│   │   ├── web-design/SKILL.md              # Surface Modes (Operate/Read/Stage), locked dials & styling patterns
│   │   ├── mobile-web-ui/SKILL.md           # Mobile-first viewports, dvh, safe areas, scanner & offline states
│   │   ├── nextjs-app-router/SKILL.md       # Next.js App Router boundaries, middleware & Route Handler patterns
│   │   ├── qr-crypto-idempotency/SKILL.md   # HMAC-SHA256, TablesDB OCC single-redemption & idempotency API
│   │   ├── appwrite-cloud/SKILL.md          # Appwrite TablesDB, Storage, Functions & Realtime client/server API
│   │   ├── streaming-pdf-ticket/SKILL.md    # Vector PDF A4 quadrant sheet & ticket stub generator
│   │   └── versioning/SKILL.md              # 3-tier semantic versioning & points-based patch scoring
│   └── README.md                            # Agent evaluation guidelines & architectural checklist
├── src/                                     # Next.js App Router application source
├── functions/                               # Appwrite Cloud Functions (node-26)
├── scripts/                                 # Appwrite setup, seeding, deployment, and smoke-test scripts
├── appwrite.config.json                     # Canonical Appwrite Cloud Pro manifest (16 core + 4 realtime tables)
├── appwrite.json                            # Legacy Appwrite manifest subset (superseded by appwrite.config.json)
├── next.config.ts                           # Next.js config and HTTP defense headers (CSP, HSTS, X-Frame-Options)
├── package.json                             # Authoritative dependency versions and npm scripts
├── README.md                                # Root repository guide, user roles & CSD contribution guide
├── AGENTS.md                                # Root repository development directives
├── CONCEPT.md                               # Comprehensive concept, workflow, security & data model
├── TECHSTACK.md                             # Tech stack and Pure Appwrite Cloud Pro specification
├── QA_REPORT.md                             # Senior QA Architect & DevOps report, runbook, load test
├── LESSONS_LEARNED.md                       # Historical defects, failure modes & prevention log
└── repository_map.md                        # Repository layout and spatial map
```

## Source Tree Reference
* `src/app/` — App Router pages (`/`, `/admin`, `/exhibitor`, `/login`, `/notifications`, `/presentation`, `/production`, `/projects`, `/registration`, `/validate`) and REST Route Handlers under `src/app/api/` (`admin`, `auth`, `booths`, `cards`, `exhibitor`, `health/warm`, `history`, `production`, `programs`, `registration`, `vote`).
* `src/components/` — Role-scoped and shared UI components (`admin`, `exhibitor`, `notifications`, `presentation`, `production`, `public`, `registration`, `ui` containing `qr-scanner.tsx`, `searchable-program-picker.tsx`, `simple-select.tsx`).
* `src/lib/` — Core server and client modules:
  - `src/lib/db/tablesdb.ts` — Appwrite TablesDB client (`getTablesDB`), 16 `CORE_TABLES` / 4 `REALTIME_TABLES` constants, `runTablesDbTransaction`, `listAllRows`, `deriveTallyRowId`, and error helpers.
  - `src/lib/appwrite/` — Server broadcasts/storage/function triggers (`server.ts`), browser Realtime subscriptions/poller/deduplicator (`client.ts`), and strict Zod payload schemas (`schemas.ts`).
  - `src/lib/auth/session.ts` — HMAC-SHA256 cookie signing/verification (`getVerifiedSessionClaims`, `getCurrentUser`).
  - `src/lib/crypto/stub-tokens.ts` — In-memory QR and manual PIN HMAC-SHA256 signing and timing-safe verification.
  - `src/lib/security/` — Bounded JSON parsing (`request-body.ts`), rate limiting (`rate-limiter.ts`), and TablesDB idempotency receipts (`idempotency.ts`).
  - `src/lib/pdf/` — 4-up A4 geometry (`a4-geometry.ts`), 52-booth grid (`booth-grid.ts`), vector QR renderer (`vector-qr.ts`), sheet renderer (`a4-sheet-renderer.ts`), and batch persistence (`local-generator.ts`, `MAX_BATCH_CARDS = 140`).
  - `src/lib/scanner/feedback.ts` — Web Audio + haptic scan feedback utilities.
  - `src/lib/audit/log.ts`, `src/lib/registration/demographics.ts`, `src/lib/version/releases.ts`, and `src/lib/test/` (`standards-checker.ts`, audit/WS/browser QA suites).
* `functions/` — Appwrite Cloud Functions (`generate-bingo-pdf`, `cleanup-idempotency-sessions`, `compute-leaderboard-snapshot` triggered on `tablesdb.itech2027-core.tables.votes.rows.*.create`, and `keep-warm-orchestrator`).
* `scripts/` — TablesDB provisioning and seeding (`setup-tablesdb.ts`, `seed-tablesdb.ts`), deployment (`deploy-appwrite-functions.mjs`, `deploy-appwrite-site.mjs`), PDF viewer asset prep (`prepare-pdf-viewer.mjs`), and deployed smoke tests (`test-deployed-site.mjs`).
