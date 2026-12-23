# AGENTS.md - Development Directives for Itechtivity 2027

> **Author:** Daniel Bobis (GitHub: [@ItsMeYourNightmare](https://github.com/ItsMeYourNightmare))
> **Assisted by:** OpenAI Codex and Google Gemini

## Project context

Itechtivity 2027 is a university capstone voting application for up to six awards, using physical Bingo Cards with detachable QR stubs. Preserve its security, concurrency, and mobile usability requirements.

Stack: Next.js App Router (TypeScript) on Appwrite Cloud Pro only: Sites SSR, TablesDB (`itech2027-core` for persistence, `itech2027-db` for Realtime/cache), Storage, Functions, and Realtime. [package.json](package.json), the lockfile, and [appwrite.config.json](appwrite.config.json) are authoritative for versions, scripts, tables, and functions; documents must not pin values those files already own.

## Always-on invariants

These apply to every task, including UI-only work. The owning rule file holds the full requirement.

1. Verify QR stub and session HMAC signatures in memory before any database call, with a byte-length check before every `crypto.timingSafeEqual`. ([security](.agents/rules/security.md))
2. Derive caller identity, role, and exhibitor `boothId` from the verified server session only; never from client input. ([security](.agents/rules/security.md))
3. Run every check-then-write state change (vote redemption, card binding) inside one `runTablesDbTransaction`, with its idempotency receipt in the same transaction. ([security](.agents/rules/security.md))
4. Keep every `itech2027-core` table at empty permissions (`[]`). Anything written to `itech2027-db` is publicly readable. ([security](.agents/rules/security.md))
5. Validate all external input with Zod at the entry point; no `any` or type-escape comments. ([craftsmanship](.agents/rules/code-craftsmanship.md))
6. Changes to signing algorithms, RBAC, table permissions, index or table drops, and new unauthenticated mutation endpoints require explicit human approval. ([security](.agents/rules/security.md#7-approval-boundaries))
7. Never emit emojis in responses, code, comments, commit messages, or UI.

## Rules: read before editing

Read every rule file that matches the paths you will change. Links do not load contents automatically. Rules own policy; skills own procedures and must not override rules.

| You will change | Read |
|---|---|
| Any TypeScript or JavaScript | [code-quality](.agents/rules/code-quality.md) and [code-craftsmanship](.agents/rules/code-craftsmanship.md) |
| `src/app/api/**`, `src/middleware.ts`, `src/lib/{auth,crypto,db,security,appwrite,audit}/**`, `functions/**`, `next.config.ts`, `appwrite.config.json` | [security](.agents/rules/security.md) and [architecture](.agents/rules/architecture.md) |
| Pages, layouts, `src/components/**`, CSS, Tailwind classes | [ui-ux](.agents/rules/ui-ux.md) |
| Infrastructure, deployment, workflows, PDF generation, Realtime | [architecture](.agents/rules/architecture.md) |
| Architecture review or audit | All five rule files and the [evaluation guide](.agents/README.md) |

If guidance conflicts, preserve security and access controls, follow the owning rule file for its subject, and report the conflict before making affected changes. Known unresolved conflicts are tracked in [Open issues](.agents/README.md#open-issues); do not silently "fix" them in either direction.

## Skills: read before the matching task

| Task | Skill |
|---|---|
| Route Handlers, pages, Server/Client Component boundaries, request perimeter | [nextjs-app-router](.agents/skills/nextjs-app-router/SKILL.md) |
| QR signatures, vote redemption, card binding, idempotent retries | [qr-crypto-idempotency](.agents/skills/qr-crypto-idempotency/SKILL.md) |
| TablesDB queries, Storage, Functions, Realtime subscriptions | [appwrite-cloud](.agents/skills/appwrite-cloud/SKILL.md) |
| Bingo card PDF generation and download | [streaming-pdf-ticket](.agents/skills/streaming-pdf-ticket/SKILL.md) |
| Visual styling, typography, Surface Modes | [web-design](.agents/skills/web-design/SKILL.md) |
| Handheld layouts, forms, scanner, feedback, offline states | [mobile-web-ui](.agents/skills/mobile-web-ui/SKILL.md) |
| Finishing or reviewing any UI change (4-pass gate) or reviewing for AI boilerplate | [anti-slop](.agents/skills/anti-slop/SKILL.md) |
| Formatting a new function or module, writing comments | [code-quality](.agents/skills/code-quality/SKILL.md) |
| Release entries, version numbers, contributor attribution | [versioning](.agents/skills/versioning/SKILL.md) |

## Working safely

- Check `git status` before edits. Preserve unrelated local changes; stop if overlapping changes cannot be safely preserved.
- Locate files with [repository_map.md](repository_map.md) and verify paths against the checkout. If the map and one targeted search cannot locate the target, ask for the path rather than searching without bounds.
- Trace callers and dependencies before changing shared behavior; update affected references together.
- When a change makes a skill, rule, or open issue inaccurate, update that file in the same change. Search `.agents/` for the names of the functions, routes, and files you changed.
- Do not delete files, drop database tables or columns, force Git operations, or remove core environment configuration without explicit `CONFIRM` authorization. Show the exact command and `[REQUIRES CONFIRMATION: description]` first.
- Keep scratch output and multi-agent working notes outside `.agents/`; that folder holds only governing rules, skills, and the evaluation guide.

## Verification and delivery

Run the checks that match the change (scripts live in [package.json](package.json)):

| Change | Checks |
|---|---|
| Any code | `npx tsc --noEmit`, `npm run lint -- --max-warnings=0`, `npm run build` |
| QR or signature logic | `npm run test:crypto` |
| PDF generation | `npm run test:pdf` |
| Ticket lifecycle (vote, bind, void) | `npm run test:perf` first (no database), then `npm run test:e2e:flow`, `npm run test:registration-gate` |
| Caching, list reads, or scanner tally | `npm run test:perf` |
| Realtime or WebSocket | `npm run test:ws` |
| Audit or regression suites | `npm run test:audit` |
| UI | Exercise affected pages at 360-430px before desktop; `npm run test:e2e:browser` for the headless matrix |
| Documentation only | Check links, requirement coverage, consistency, and `git diff --check` |

`test:e2e:flow`, `test:registration-gate`, and `test:e2e:browser` write and delete rows. They load `.env.local` before `.env` and refuse to run against the live project; use local Appwrite or an isolated copy, and never bypass the guard (`src/lib/test/isolated-env.ts`). Every suite that calls the real database must import that guard first; `npm run test:qa-fixes` fails when one does not. For `test:e2e:browser`, the app at `BASE_URL` must use the same project. Report the change, the checks actually run, and remaining limitations; keep local, production, and physical-device evidence distinct.
