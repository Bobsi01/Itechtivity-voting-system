# Agent Evaluation Guide - Itechtivity 2027

> **Author:** Daniel Bobis (GitHub: [@ItsMeYourNightmare](https://github.com/ItsMeYourNightmare))
> **Assisted by:** OpenAI Codex and Google Gemini

Start with [AGENTS.md](../AGENTS.md) for invariants, which rules and skills to read, and verification commands. This guide covers reviews: what to examine, what evidence to bring, and the register of known open issues. It does not restate rules.

## Layout of this folder

| Path | Owns | Changes when |
|---|---|---|
| `rules/*.md` | Policy: what must always be true | The owner changes a requirement |
| `skills/*/SKILL.md` | Procedures, module references, examples | Code or workflow changes |
| `README.md` (this file) | Review method and open issues | An issue is found or resolved |

Each requirement has exactly one home. Other files link to it by rule number or anchor instead of copying it. When a document drifts from code, fix the owning file and its links; do not add another summary.

## Review focus

Evaluate under event-day conditions: intermittent Wi-Fi, constrained container memory, concurrent scans, dim lighting, and mobile browser limits. Tie every proposal to a demonstrated failure mode or measurable benefit.

- **Cryptography and redemption:** Can malformed tokens reach the database? Can concurrent scans or retries create extra votes or partial state? ([security 1-3](rules/security.md))
- **Authorization and isolation:** Can an account act outside its role, reach another booth, or read competitor tallies through APIs or Realtime? ([security 4](rules/security.md#4-access-control-and-tenant-isolation))
- **Resources and persistence:** Do PDF batches stay within memory and transaction limits? Do exports survive container replacement? ([architecture](rules/architecture.md))
- **Handheld operation:** Can registration and exhibitor flows be completed at 360px, in dim light, with a dropping network? ([ui-ux](rules/ui-ux.md))
- **Maintainability:** Can a student follow validation, state transitions, persistence, and error handling? ([code-quality](rules/code-quality.md), [code-craftsmanship](rules/code-craftsmanship.md))

## Evidence and proposals

1. Identify the affected route, handler, component, or service and trace its dependencies.
2. State the failure trigger, current behavior, expected behavior, and impact. Label unverified assumptions `UNVERIFIED`.
3. Assess security, concurrency, tenant isolation, compatibility, and recovery implications.
4. Run the checks from [AGENTS.md](../AGENTS.md#verification-and-delivery), using isolated data for anything that mutates state.
5. Report files changed and checks performed, keeping source inspection, local runtime, production, and physical-device evidence separate.

## Open issues

Known conflicts between documented policy and the current code or configuration. Each needs an owner decision or a code change; until then, do not "fix" one silently in either direction. Items marked (approval) fall under [security 7](rules/security.md#7-approval-boundaries). Remove an entry when it is resolved.

| ID | Issue | Evidence | Decision needed |
|---|---|---|---|
| OI-1 (approval) | Realtime data exposes every booth's tallies. `itech2027-db` tables are `read("any")`; vote broadcasts carry `boothId` and `totalVotesForAward` for all booths, and the exhibitor client receives every event and filters on the device. This conflicts with the exhibitor isolation goal in security 4.2-4.3. | `appwrite.config.json` (`itech2027-db` table permissions); `src/lib/appwrite/schemas.ts:7-15`; `src/components/exhibitor/mobile-scanner.tsx:111-116` | Either accept public live standings and amend security 4.3, or stop broadcasting counts (send a change signal only and refetch through the booth-scoped API) and restrict `leaderboard_cache`. Since the 2026-12 performance work, `leaderboard_cache` is no longer refreshed on votes (the function has no event trigger); its last snapshot stays public until it is deleted. |
| OI-2 | Broadcast schemas require UUIDs, but booth IDs, award IDs, and registration transaction IDs are created with `ID.unique()`, which is not a UUID. The broadcast helpers parse with these schemas, so vote and registration broadcasts likely fail validation and are logged only as warnings, leaving clients on polling. Runtime effect `UNVERIFIED`. | `src/lib/appwrite/schemas.ts:8,10,43`; `scripts/seed-tablesdb.ts:95,203`; `src/app/api/registration/bind/route.ts:252`; `src/lib/appwrite/server.ts:90,109` | Replace `.uuid()` with the Appwrite ID pattern from security 5, then confirm with `npm run test:ws`. |
| OI-3 | Stale schedules in the manifest. `appwrite.config.json` sets `keep-warm-orchestrator` to `*/2 * * * *` and `cleanup-idempotency-sessions` to `0 */6 * * *`, while the plan disallows native cron and the workflows own scheduling (keep-warm runs every 5 minutes). `scripts/deploy-appwrite-functions.mjs` does not push schedules, but an `appwrite push` with the CLI would. | `appwrite.config.json` (`functions[].schedule`); `.github/workflows/keep-warm-scheduler.yml:6` | Clear the `schedule` values in the manifest. |
| OI-4 (approval) | `next.config.ts` sends `X-XSS-Protection: 1; mode=block`. The header is deprecated and current OWASP guidance is to send `0` or omit it, relying on the CSP. | `next.config.ts:57-58` | Change to `0` or remove. |
| OI-5 | Next.js 16 renamed the `middleware.ts` convention to `proxy.ts` (Node.js runtime). The perimeter still lives in `src/middleware.ts`; it keeps working while deprecated. Build-warning status in this repo `UNVERIFIED`. | `src/middleware.ts`; `package.json` (`next`) | Migrate to `src/proxy.ts` and update architecture 1, the nextjs-app-router skill, and `repository_map.md` together. |
| OI-6 | The root viewport disables pinch zoom (`maximumScale: 1`, `userScalable: false`), which conflicts with WCAG 1.4.4 (resize text). It was chosen for kiosk lock-in. | `src/app/layout.tsx:13-14` | Keep the kiosk lock as a documented exception, or allow zoom. |
| OI-7 (approval) | `getClientIp` uses the leftmost `X-Forwarded-For` hop. If the hosting edge does not overwrite that header, clients can spoof it and evade IP-keyed rate limits (login, card validation). Hosting behavior `UNVERIFIED`. | `src/lib/security/rate-limiter.ts:100-112` | Confirm what Appwrite Sites forwards; if spoofable, key on the trusted hop or on a header the edge controls. |
| OI-8 | `html5-qrcode` is still declared as a dependency, but nothing in `src/` imports it; scanning uses `getUserMedia` plus `jsQR`. TECHSTACK.md still describes it. | `package.json` (`dependencies.html5-qrcode`); `grep -rn html5-qrcode src` returns nothing | Remove the dependency and update TECHSTACK.md, or record why it is kept. |
| OI-9 (approval) | The perimeter has no role gate for `/api/exhibitor/*`. Any authenticated role passes `src/middleware.ts` there; the handlers return 403 for roles other than `EXHIBITOR` or `ADMIN`, so only one layer protects these routes. | `src/middleware.ts` (the `/api/*` role checks cover admin, production, registration, vote, and booths only); `src/app/api/exhibitor/booth/route.ts:92,135`; `src/app/api/exhibitor/members/route.ts:77,108` | Add an `EXHIBITOR` or `ADMIN` gate for `/api/exhibitor` to the middleware. |
| OI-10 | Deferred tooling. Mechanical rules are not yet machine-enforced: the opening-brace blank line (code-quality 2.1) has no lint rule, and `standards-checker.ts` only runs against rendered pages in `npm run test:e2e:browser`, not in `npm run lint` or CI. On 2026-12-09 the measurement command below found 215 of 283 single-line `function` declarations in `src/` already follow the blank-line convention; 68 in 35 files do not, so enabling enforcement today would fail `npm run lint -- --max-warnings=0`. Deferred because the restructure was limited to documents. | `eslint.config.mjs` (no spacing rule); `src/lib/test/standards-checker.ts`; `package.json` (`lint`, `test:e2e:browser`) | Either add a local ESLint rule plus a one-time reformat of the 35 files, or drop the convention; then shrink code-quality 2.1 to one line. |
| OI-11 | `/projects` has no degraded state. When the Appwrite database read quota ran out on 2026-12-09, the landing page fell back to placeholder content but `/projects` returned 500 on every view, which breaks ui-ux Rule 14. The landing summary is now cached for 5 minutes; the directory still reads on every request. | `src/app/projects/page.tsx` (uncaught `listAllRows` in `Promise.all`); Appwrite site logs, 2026-12-09 | Add a cached read and an "unavailable" state to `/projects`, and review read volume against the plan quota. |

**OI-10 measurement command** (run from the repository root; counts declarations whose signature fits on one line and ends with `{`, then checks whether the next line is blank):

```bash
node -e "const fs=require('fs'),p=require('path');let t=0,b=0,f=new Set();(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const q=p.join(d,e.name);if(e.isDirectory())w(q);else if(/\.tsx?$/.test(e.name)){const L=fs.readFileSync(q,'utf8').split(/\r?\n/);L.forEach((l,i)=>{if(/^\s*(export\s+)?(default\s+)?(async\s+)?function\b/.test(l)&&/\{\s*$/.test(l)&&i+1<L.length){t++;if(L[i+1].trim()==='')b++;else f.add(q)}})}}})('src');console.log('total',t,'blank',b,'missing',t-b,'files',f.size)"
```

Output on 2026-12-09: `total 283 blank 215 missing 68 files 35`.
