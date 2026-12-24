# Repository Map - Itechtivity 2027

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
│   ├── rules/                               # Policy only; one home per requirement (read per AGENTS.md routing table)
│   │   ├── architecture.md                  # App Router boundaries, Appwrite platform, two databases, data modeling, scheduling
│   │   ├── security.md                      # HMAC, state machines, idempotency, route matrix, permissions, headers, approvals
│   │   ├── ui-ux.md                         # UI Rules 1-14 (zero emojis, monochrome, mobile-first, states)
│   │   ├── code-craftsmanship.md            # Strict typing, concrete implementations, explicit error handling
│   │   └── code-quality.md                  # Student-friendly naming, vertical spacing, balanced comments
│   ├── skills/                              # Procedures, module references, and examples (no policy)
│   │   ├── anti-slop/SKILL.md               # Anti-slop code/copy checks & 4-pass UI hardening gate
│   │   ├── code-quality/SKILL.md            # Worked formatting example and pre-commit checklist
│   │   ├── web-design/SKILL.md              # Surface Modes (Operate/Read/Stage), locked dials & styling patterns
│   │   ├── mobile-web-ui/SKILL.md           # Mobile-first viewports, dvh, safe areas, scanner & offline states
│   │   ├── nextjs-app-router/SKILL.md       # Component boundaries, request perimeter, mutation handler template
│   │   ├── qr-crypto-idempotency/SKILL.md   # Token module, vote and bind pipelines, idempotency API
│   │   ├── appwrite-cloud/SKILL.md          # Appwrite TablesDB, Storage, Functions & Realtime client/server API
│   │   ├── streaming-pdf-ticket/SKILL.md    # Vector PDF A4 quadrant sheet & ticket stub generator
│   │   └── versioning/SKILL.md              # 3-tier semantic versioning & points-based patch scoring
│   └── README.md                            # Review method, evidence standard, and open-issues register
├── .claude/
│   ├── launch.json                          # Dev server definitions for the Claude preview pane
│   └── skills/                              # Claude Code pointers to .agents/skills (no content of their own)
├── .agent-runs/                             # Gitignored multi-agent working notes and transcripts (not governing docs)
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
* `src/app/` - App Router pages (`/`, `/admin`, `/exhibitor`, `/login`, `/notifications`, `/presentation`, `/production`, `/projects`, `/registration`, `/validate`) and REST Route Handlers under `src/app/api/` (`admin`, `auth`, `booths`, `cards`, `exhibitor`, `health/warm`, `history`, `production`, `programs`, `registration`, `vote`).
* `src/components/` - Role-scoped and shared UI components (`admin`, `exhibitor`, `notifications`, `presentation`, `production`, `public`, `registration`, `ui` containing `qr-scanner.tsx`, `searchable-program-picker.tsx`, `simple-select.tsx`).
* `src/lib/` - Core server and client modules:
  - `src/lib/db/tablesdb.ts` - Appwrite TablesDB client (`getTablesDB`), 16 `CORE_TABLES` / 4 `REALTIME_TABLES` constants, `runTablesDbTransaction`, `listAllRows`, `deriveTallyRowId`, stub and account claim rows, and error helpers.
  - `src/lib/appwrite/` - Server broadcasts/storage/function triggers (`server.ts`), browser Realtime subscriptions/poller/deduplicator (`client.ts`), and strict Zod payload schemas (`schemas.ts`).
  - `src/lib/auth/session.ts` - HMAC-SHA256 cookie signing/verification (`getVerifiedSessionClaims`, `getCurrentUser`).
  - `src/lib/crypto/stub-tokens.ts` - In-memory QR and manual PIN HMAC-SHA256 signing and timing-safe verification.
  - `src/lib/security/` - Bounded JSON parsing (`request-body.ts`), rate limiting (`rate-limiter.ts`), and TablesDB idempotency receipts (`idempotency.ts`).
  - `src/lib/pdf/` - 4-up A4 geometry (`a4-geometry.ts`), 52-booth grid (`booth-grid.ts`), vector QR renderer (`vector-qr.ts`), sheet renderer (`a4-sheet-renderer.ts`), and batch persistence (`local-generator.ts`, `MAX_BATCH_CARDS = 140`).
  - `src/lib/scanner/feedback.ts` - Web Audio + haptic scan feedback utilities; `decode-image.ts` (image QR decode, lazy `loadJsQR`); `apply-vote-to-tally.ts` (optimistic scanner tally update); `repeat-guard.ts` (ignores a code still in view); `frame.ts` (visible preview crop, reads a QR only when it is the sole one found); `scan-gate.ts` (which entries wait while one is being sent); `vote-failure.ts` (heading and next step for a refused or lost vote).
  - `src/lib/http/` - `api-error.ts` (`describeApiError`, readable text for API failures; `keepsRequestKey`, `needsSignIn`) and `staff-fetch.ts` (`staffFetch`, sign-in redirect on 401).
  - `src/lib/awards/` - Shared ranks and podium places with ties (`standings.ts`) and duplicate-title check (`titles.ts`).
  - `src/lib/export/csv.ts`, `src/lib/export/file-timestamp.ts` (Philippine time in file names), `src/lib/ui/latest-only.ts`, `src/lib/ui/search.ts` (search box matching), `src/lib/ui/use-broken-images.ts` (fallback for pictures that fail to load), `src/lib/ui/use-modal-focus.ts` (dialog focus, and its return to a button that was busy), `src/lib/ui/tab-strip.ts` (keeps the selected tab in view), `src/lib/production/batch-search.ts`, `src/lib/production/batch-progress.ts` (unfinished batch in the history) - CSV building, stale-response guard, print batch search.
  - `src/lib/cache/reference-data.ts` - Cached public catalog (`readPublicCatalog`, tag `public-catalog`), 30 s awards memo (`getAwardsCached`), and `invalidateReferenceData` called by booth, award and program mutations.
  - `src/lib/booths/` - Program codes (`programs.ts`, zod-free for public bundles) and their server schema (`program-schema.ts`); map slots (`map-slots.ts`, zod-free) with `map-slot-schema.ts`; logo and cover address rules (`image-url.ts`); PNG and JPEG content detection shared by the upload route and the PDF loader (`image-signature.ts`); the exhibitor form's unsaved changes, kept across tab switches (`profile-draft.ts`).
  - `src/lib/cards/` (`card-status-change.ts` what a void or restore writes, `voided-votes.ts` which votes are out of the results, `card-inspector-view.ts` inspector wording, `status-copy.ts` public checker wording). Refunds of voided cards: `src/app/api/admin/cards/refund/route.ts`, with the amounts in `src/lib/registration/payment.ts`.
  - Booth accounts: `src/app/api/admin/booths/members/route.ts` (list, change email and remove, `ADMIN` only) and `src/components/admin/booth-members.tsx` (the list and confirm dialog inside the booth form).
  - `src/lib/audit/` (`log.ts` entry writing and summaries, `short-summary.ts` audit list and detail titles), `src/lib/registration/` (`demographics.ts` bind schema, `card-serial.ts` typed and scanned serials, `history-search.ts` minimum search length, `payment.ts` card price, payment methods and desk totals), `src/lib/version/releases.ts`, and `src/lib/test/` (`standards-checker.ts`, `isolated-env.ts` live-project guard, audit/WS/browser QA suites).
* `functions/` - Appwrite Cloud Functions (`generate-bingo-pdf`, `cleanup-idempotency-sessions`, `compute-leaderboard-snapshot` (manual only, no event trigger), and `keep-warm-orchestrator`).
* `scripts/` - TablesDB provisioning and seeding (`setup-tablesdb.ts`, `seed-tablesdb.ts`; both refuse the live project unless run with `-- --live`, see `scripts/lib/live-project-guard.ts`), deployment (`deploy-appwrite-functions.mjs`, `deploy-appwrite-site.mjs`), PDF viewer asset prep (`prepare-pdf-viewer.mjs`), deployed smoke tests (`test-deployed-site.mjs`), per-route client JS report (`measure-route-js.mjs`), and the TablesDB capability probe (`probe-perf-capabilities.ts`).
