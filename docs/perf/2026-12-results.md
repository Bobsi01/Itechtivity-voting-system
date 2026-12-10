# Performance results, December 2026

Branch `perf/capacity`, measured against the [baseline](2026-12-baseline.md). Plan: [2026-12-10-performance-capacity](../superpowers/plans/2026-12-10-performance-capacity.md).

All evidence is from the local isolated setup (Docker Appwrite 2.8.0, project `itechtivity-2027-local`) and local production builds. Nothing here was measured on Appwrite Cloud, on the deployed Site, or on physical devices.

## Targets

| Metric | Before | After | Target | Met | Evidence |
|---|---|---|---|---|---|
| Sequential Appwrite calls before a vote response | 16 | 6 | 6 | Yes | Measured by the depth tracker in `src/lib/test/test-vote-roundtrips.ts` |
| Appwrite calls in the vote route plus the functions it triggers | up to 32 | 12, no function runs | 7 | No | Counted: account check, transaction create, 4 parallel reads, 3 parallel reads, 1 batched staging call, commit, 1 best-effort broadcast. The reads now run in parallel but are still separate calls; fewer calls would mean caching vote preconditions, which weakens the freeze and stub checks. |
| Sequential Appwrite calls before a bind response | about 17 | 6 | not set | - | Measured by `src/lib/test/test-bind-roundtrips.ts` |
| Client refetches caused by votes | 1 per vote per own-booth device, 1 per vote per admin screen | Scanner: none for its own vote (applied from the response), then at most 1 per 5 s. Admin: at most 1 per 3 s. Audit trail: at most 1 per 5 s. | at most 1 per 3 s per screen | Yes | `createTrailingThrottle` behaviour pinned by `src/lib/test/test-scanner-tally.ts` |
| Realtime vote messages per scanner | every vote in the venue | own booth only | not set | Local only | Probe on local Appwrite: a `boothId` filtered subscriber received only its booth's rows. Cloud behaviour `UNVERIFIED`; the client keeps its own booth check either way. |
| Realtime messages per vote on `system_events` | 1 per connected staff device | 0 | not set | Yes | Assertion (i) in `test-vote-roundtrips.ts` |
| Appwrite calls per `/projects` view | 3 lists, each with a COUNT | 0 on cache hit | 0 on cache hit | Yes | Production build served `/projects` with Appwrite unreachable; catalog cached for 300 s and invalidated by admin edits |
| Server render per `/validate` view | dynamic | static file | static | Yes | Build route table marks `/validate` as static |
| `/` | dynamic | static, revalidated every 300 s | not set | Yes | Build route table: revalidate 5m |
| Route JS gzip, `/validate` | 111 KB | 64 KB | 65 KB or less | Yes | `node scripts/measure-route-js.mjs` |
| Route JS gzip, `/projects` | 106 KB | 74 KB | 80 KB or less | Yes | same; no zod code in any `/projects` chunk |
| Route JS gzip, `/exhibitor` | 150 KB | 105 KB | 105 KB or less | Yes, at the limit | same |
| p50/p95 latency per role under load | not measured | not measured | set from Task 0 | `UNVERIFIED` | k6 is not installed and no Cloud test project exists |

## Route JS after (gzip, excluding the 129 KB shared root chunks)

| Route | Before | After |
|---|---|---|
| `/exhibitor` | 150 | 105 |
| `/registration` | 143 | 98 |
| `/admin` | 124 | 125 |
| `/validate` | 111 | 64 |
| `/projects` | 106 | 74 |
| `/production` | 91 | 92 |
| `/presentation` | 79 | 79 |
| `/` | 71 | 68 |
| `/login` | 51 | 51 |

jsQR (about 130 KB raw) now loads only when the camera starts or an image is decoded, confirmed in the browser on `/validate`.

## Checks run on the final build

All exit 0 against local Appwrite: `npx tsc --noEmit`, `npm run lint -- --max-warnings=0`, `npm run build`, `test:crypto`, `test:pdf`, `test:e2e:flow`, `test:registration-gate`, `test:ws`, `test:audit`, `test:perf`, `test:e2e:browser` (62 checks, 3 viewports) and `git diff --check`.

## What still needs the real environment

1. Run `npx tsx scripts/probe-perf-capabilities.ts` against a Cloud test project before deploying. The batched `createOperations` staging, `total: false`, `Query.select` with system columns and Realtime query filters were verified on local Appwrite 2.8.0 only.
2. Apply the two new indexes (`idx_votes_booth_scanned`, `idx_reg_tx_user_created`) to production, then run `npm run deploy:functions` so `compute-leaderboard-snapshot` loses its event trigger.
3. Run a k6 ramp against the isolated Cloud project to set and check latency targets.
4. Owner decisions D1 to D4 in the plan remain open. D4 is only needed if the Cloud probe shows Realtime filters are ignored.
