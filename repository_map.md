# Repository Map — Itechtivity 2027

## Project Overview
* **Name:** Itechtivity 2027 Voting System
* **Tech Stack:** Next.js App Router (TypeScript) + 100% Appwrite Cloud (Pro Tier: Sites SSR, TablesDB, Storage, Functions, Realtime)
* **Status:** System Architecture, Governance Rules, Skills & Runbooks Established

## Workspace Structure
```
c:\Workspace\Itech 2027\
├── .git/                                    # Git repository metadata
├── .agents/
│   ├── rules/                               # Modular governance & quality rules
│   │   ├── architecture.md                  # App Router, infrastructure, streaming & persistence
│   │   ├── security.md                      # Security, HMAC, timing attacks, atomic locks, RBAC
│   │   ├── ui-ux.md                         # UI rules: NO emojis, NO background color on text/icons
│   │   ├── code-craftsmanship.md            # Anti-slop, zero 'any', no trivial comments
│   │   └── code-quality.md                  # Student-friendly naming, vertical spacing, balanced comments
│   ├── skills/                              # Modular specialized agent workflows
│   │   ├── anti-slop/SKILL.md               # Anti-slop craftsmanship guidelines
│   │   ├── code-quality/SKILL.md            # Code formatting mannerisms, spacing, and naming standards
│   │   ├── web-design/SKILL.md              # Web design & UI styling standards (Zero emoji/bg-color)
│   │   ├── mobile-web-ui/SKILL.md           # Mobile-first web app viewports, dvh, touch ergonomics & PWA UX
│   │   ├── nextjs-app-router/SKILL.md       # Next.js 16 App Router architecture, middleware & route handler boundaries
│   │   ├── qr-crypto-idempotency/SKILL.md   # HMAC-SHA256, TablesDB OCC single-redemption & idempotency
│   │   ├── appwrite-cloud/SKILL.md          # Appwrite Cloud TablesDB, Storage, Functions & Realtime WebSockets
│   │   ├── streaming-pdf-ticket/SKILL.md    # Vector PDF A4 quadrant sheet & ticket stub generator
│   │   └── versioning/SKILL.md              # 3-tier semantic versioning & points-based patch scoring
│   └── README.md                            # Agent evaluation guidelines & architectural checklist
├── README.md                                # Root repository guide, user roles & CSD contribution guide
├── AGENTS.md                                # Root repository development directives
├── CONCEPT.md                               # Comprehensive concept, workflow, security & data model
├── TECHSTACK.md                             # Exhaustive tech stack, packages, and Pure Appwrite Cloud Pro spec
├── appwrite.json                            # Current Appwrite project manifest (migrating to `appwrite.config.json`)
├── QA_REPORT.md                             # Senior QA Architect & DevOps report, runbook, load test
├── LESSONS_LEARNED.md                       # Historical defects, failure modes & prevention log
└── repository_map.md                        # Repository layout and spatial map
```

## Source Tree Reference
* `src/app/` — App Router routes (`/admin`, `/registration`, `/exhibitor`, `/production`, `/presentation`, `/projects`, `/validate`, `/notifications`, `/login`, `/api`, plus planned `/api/health/warm` for Keep-Warm Orchestrator)
* `src/components/` — UI components (`admin`, `exhibitor`, `notifications`, `presentation`, `production`, `public`, `registration`, `ui`)
* `src/lib/` — Cryptography utilities, Appwrite client/server SDK, database layer (`src/lib/db/tablesdb.ts` target replacing legacy Prisma client during migration), PDF engine (`MAX_BATCH_CARDS = 140`), security & versioning
* `functions/` — Appwrite Cloud Functions (`generate-bingo-pdf`, `cleanup-idempotency-sessions`, `compute-leaderboard-snapshot` triggered on `tablesdb.itech2027-core.tables.votes.rows.*.create`, and planned `keep-warm-orchestrator`)
* `scripts/` — Deployment, verification, and seeding scripts (including planned `scripts/seed-tablesdb.ts` replacing legacy `prisma/seed.ts`)
* `appwrite.config.json` *(planned)* — Unified Appwrite Pro manifest for `itech2027-core` (15 tables), `itech2027-db` (4 Realtime/cache tables), Storage buckets, Functions, and `itechtivity-2027-site` SSR deployment
* `prisma/` *(legacy — scheduled for retirement post-migration)* — Legacy PostgreSQL schema, migrations, and seeders
