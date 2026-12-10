# Performance and Capacity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Date: 2026-12-10. Base: `Production` at `868cc89`. Status: audit complete, plan awaiting owner review. No code was changed during the audit.

**Goal:** Cut server time, Appwrite operations and client JavaScript on the event-day hot paths so the same Appwrite Sites deployment serves far more visitors and scans.

**Architecture:** Stay on Appwrite Cloud Pro and the current site specification. Shorten each request's critical path (parallel reads, one batched write per transaction, broadcasts off the response path). Stop work nobody consumes (leaderboard snapshot function, per-vote audit broadcast, duplicate refetches). Cache slowly changing reference data with explicit invalidation. Ship less JavaScript to phones.

**Tech Stack:** Next.js 16.4.6 App Router, node-appwrite 31.3.0, appwrite 29.3.1 (browser), Zod 4, motion 15, jsQR, k6 (`scripts/stress-test-prod.js`), tsx with `node:test` mocks (existing test style, see `src/lib/test/test-vote-pre-db-auth.ts`).

**Spec:** the Audit section below. Governing rules: [AGENTS.md](../../../AGENTS.md), [.agents/rules](../../../.agents/rules), open issues in [.agents/README.md](../../../.agents/README.md#open-issues).

---

## What "1000% faster" can and cannot mean here

A vote's server time is mostly sequential HTTPS round trips from the site container to TablesDB. Counted from source, `POST /api/vote` makes **16 sequential Appwrite calls** before it responds. This plan brings that to **6**. That is about 2.5x on vote latency, not 10x: the floor is Appwrite's per-call latency, which code cannot change. The 10x-class gains are in total work per request and per vote, and in public page cost:

| Metric | Today | Target | Source of today's number |
|---|---|---|---|
| Sequential Appwrite calls before a vote response | 16 | 6 | Counted, `src/app/api/vote/route.ts` |
| Appwrite calls in the vote route plus the functions it triggers | up to 32 (18 route, 2 function runs of about 7 each) | 7 | Counted |
| Client refetches caused by votes | 1 per vote per own-booth device (2 fetches, 12 calls) plus 1 per vote per admin screen (about 14 calls, 250 ms debounce) | at most 1 per 3 s per screen, whatever the vote rate | Counted, `mobile-scanner.tsx`, `live-leaderboard.tsx` |
| Appwrite calls per `/projects` view | 3 lists, each with a COUNT | 0 on cache hit | Counted, `src/app/projects/page.tsx` |
| Server render per `/validate` view | full dynamic render of a page with no data | static file | `src/app/validate/page.tsx:15` |
| Route JS gzip, `/validate` | 111 KB | 65 KB or less | Measured from `.next` build `HSrw5ng88joETlBMI9bAF` |
| Route JS gzip, `/projects` | 106 KB | 80 KB or less | Measured, same build |
| Route JS gzip, `/exhibitor` | 150 KB | 105 KB or less | Measured, same build |
| p50/p95 latency per role under the k6 ramp | not measured | set from Task 0 | `UNVERIFIED` until Task 0 |

Route JS figures exclude the shared root chunks (about 140 KB gzip of React and runtime on every page). Every millisecond effect is `UNVERIFIED` until Task 0 measures it. Reducing reads is also an availability fix: the database read quota ran out on 2026-12-09 ([OI-11](../../../.agents/README.md#open-issues)).

## Audit

Evidence: source inspection of `868cc89` and the existing production build in `.next`. No production, runtime-load or physical-device measurements were taken.

Event-day hot paths: visitors on `/`, `/projects`, `/validate`, `POST /api/cards/validate`; about 52 booth scanners on `POST /api/vote`, `GET /api/booths` and Realtime; registration desks on `POST /api/registration/bind` and `GET /api/history`; admin and projector on `/api/admin/stats`, `/api/admin/config`, audit logs and `/presentation`.

| ID | Sev | Where | What happens | Effect | Task |
|---|---|---|---|---|---|
| P1 | High | `src/app/api/vote/route.ts:194-507` | 9 reads, 5 staged writes, create and commit run one after another; the response also waits for `broadcastVoteEvent` (line 497). | 16 round trips per scan. | 3 |
| P2 | High | `vote/route.ts:507`, `appwrite.config.json:471`, `scripts/deploy-appwrite-functions.mjs:218` | Each vote runs `compute-leaderboard-snapshot` twice: once explicitly, once from the votes create event. Each run lists all tallies, booths and awards and upserts `leaderboard_cache`. Nothing in `src/` reads `leaderboard_cache` (grep). | 2 executions and about 14 calls per vote, all wasted. | 4 |
| P3 | High | `src/app/projects/page.tsx:23,54-65` | `force-dynamic`, 3 uncached `listAllRows` per view, no error handling. | Busiest public page does database work per view; returns 500 when the quota is exhausted (OI-11). | 6 |
| P4 | High | `src/lib/db/tablesdb.ts:404`, every `listRows` | No `total: false`. Per the SDK docs, the total is counted unless it is false. Only `admin/audit-logs`, `admin/stats` and `production/files/[filename]` read `.total`. | An extra COUNT on almost every list. | 1 |
| P5 | Med | `src/app/validate/page.tsx:15` | `force-dynamic` on a page that reads no data. | Dynamic render per view. | 6 |
| P6 | Med | `src/app/page.tsx:16` | `force-dynamic` though its data is cached for 5 minutes. | Server Component render per view. | 6 |
| P7 | High | `mobile-scanner.tsx:118-123,190`; `api/booths/route.ts:91-127` | After a vote succeeds, the scanner refetches `/api/booths`, and the Realtime echo of the same vote refetches again. Each GET costs 6 calls, including 100 vote rows. Polls every 10-30 s on every booth device. | 12 calls per vote per device, plus a steady polling load. | 7, 8 |
| P8 | High | `live-leaderboard.tsx:75-139`; `api/admin/stats/route.ts:30-64` | Any vote at any booth refetches stats after a 250 ms debounce, with no in-flight guard. Each refresh also calls `/api/admin/config` only to read `isRegistrationOpen`. | Up to 4 refreshes a second per admin screen, about 14 calls each. | 7, 8 |
| P9 | Med | `vote/route.ts:489`; `src/lib/appwrite/client.ts:342-383` | Each vote also writes an `AUDIT_EVENT` row to `system_events`. Every exhibitor, cashier and admin subscribes to that whole channel and filters on the device. | Realtime messages per vote: 2 times the connected staff devices. | 9 |
| P10 | Med | `api/history/route.ts:90-93` | For cashiers, every poll and every registration event lists the cashier's entire history to compute totals. | Cost grows linearly through the day. | 7 |
| P11 | Med | `api/registration/bind/route.ts:191-380` | Reads and staged writes run one at a time (about 17 sequential calls). | Desk wait per sale. | 5 |
| P12 | Med | `src/lib/booths/programs.ts:1-4` | Imports zod only to build a constant that the public directory imports. | `/projects` ships a 30 KB gzip zod chunk (`1lb3pwa9ztgh6.js`). | 10 |
| P13 | Med | `src/components/ui/qr-scanner.tsx:5`; `src/lib/scanner/decode-image.ts:1` | jsQR is imported statically. | 49 KB gzip (`3yfdsb557nw-4.js`) loads before the camera starts on `/validate`, `/exhibitor` and `/registration`. | 10 |
| P14 | Low | 8 files in `src/components/public/` | Full `motion` components. | About 50 KB gzip of motion chunks on public pages. | 10 |
| P15 | Low | `src/middleware.ts:50-56` | `crypto.subtle.importKey` on every API and portal request. | Small CPU cost per request. | 1 |
| P16 | Low | `appwrite.config.json:138,218-223` | Votes sorted by `scannedAt` within a booth, and transactions sorted by `$createdAt` within a cashier, have no matching composite index. | Sort cost grows with table size. | 2 |
| P17 | Low | `cards/validate/route.ts:244`, `booths/route.ts:105`, `history/route.ts:144` | Lists all awards on every request. | One extra call per public check and per scanner poll. | 6, 7 |
| P18 | Info | `src/lib/auth/session.ts:172-209` | Every authenticated call reads the user row for live revocation (security 4.2 and 6). | One call per request. Caching it changes revocation timing. | D1 only |

Already sound: HMAC checks run in memory before any database call; the rate limiter is in memory and cheap; broadcasts are best-effort; PDF generation is not on the event-day path; the browser client multiplexes Realtime channels.

## Owner decisions (not in the default scope)

| ID | Decision | Why it is gated |
|---|---|---|
| D1 (approval) | Cache resolved account state in `getCurrentUser` for 5-10 s. Saves 1 call per authenticated request; delays revocation by up to the TTL. | Changes "live" account checks (security 4.2, 6). |
| D2 (approval) | `/api/cards/validate` allows 30 requests per minute per client IP (`route.ts:98-99`). If venue Wi-Fi NATs every visitor behind one IP, the whole venue shares 30 checks a minute. | IP keying is [OI-7](../../../.agents/README.md#open-issues). |
| D3 (approval, destructive) | Delete `functions/compute-leaderboard-snapshot` and the `leaderboard_cache` table after Task 4 has stopped triggering them. | Deleting files and dropping tables needs `CONFIRM`; table changes touch OI-1. |
| D4 (approval) | If Task 9 shows that Realtime query filters are not honored, split `system_events` into tables per event type. | New `read("any")` tables are a permission change (security 7). |

## Global Constraints

- Appwrite Cloud Pro only; no new services (architecture 2). Same site specification.
- HMAC verification of QR stubs and sessions stays in memory and runs before any database call (security 1).
- `getCurrentUser()` resolves before any other database work in a handler (security 4.2). Nothing may run in parallel with it.
- Every check-then-write runs inside one `runTablesDbTransaction` with its idempotency receipt and audit row (security 2, 3). Precondition reads stay inside the transaction callback.
- At most 1,000 operations per TablesDB transaction (architecture 4).
- Deterministic backstops stay: vote `$id = stub.$id` with `UNIQUE(ticketStubId)`, card activation `$id = card.$id`.
- Broadcasts are best-effort and never block or roll back a committed transaction (architecture 3; code-craftsmanship Gate 3).
- `isVotingOpen` and `isRegistrationOpen` are never cached on a mutation path.
- Zod at every entry point; no `any` or type-escape comments (Gate 1). No factory wrappers or single-use utilities (Gate 2).
- One blank line after every new function's opening brace (code-quality 2.1). No emojis, no em dashes.
- Mutating checks use an isolated Appwrite project and data, never production. `scripts/stress-test-prod.js` defaults `BASE_URL` to production, so always pass `-e BASE_URL=...`.
- Destructive actions (deleting tracked files, dropping tables or columns, forced Git) need `CONFIRM` first.
- Per AGENTS.md, every code task ends with `npx tsc --noEmit`, `npm run lint -- --max-warnings=0` and `npm run build`, plus the suites listed in the task.

## Review Focus

1. **Emergency freeze:** after an admin freezes voting, the next scan returns `403 VOTING_IS_CLOSED` with no delay. Config is never cached in the vote path. Test: Task 3, assertion (d).
2. **Two devices scan one stub at the same moment:** exactly one vote is recorded and the other device gets `TICKET_ALREADY_REDEEMED`. Batching writes must keep a duplicate create failing the whole commit. Test: Task 3 Step 1 probe (atomicity) plus `test-adversarial-voting-invariants.ts`.
3. **Retry after a dropped response:** the same key and body returns the stored response; the same key with a different stub returns `409 IDEMPOTENCY_KEY_CONFLICT`; neither stages a write. Test: Task 3, assertions (e) and (f).
4. **Database down or quota exhausted:** `/`, `/projects` and `/validate` still render with cached, last-good or "unavailable" content and never return 500. Test: Task 6, degraded-state check.
5. **Optimistic booth tally:** after a server reconcile, the scanner's tally equals the server's, and it never shows another booth's counts. Test: Task 8, `test-scanner-tally.ts`.

## File map

| File | Responsibility | Tasks |
|---|---|---|
| `src/lib/db/tablesdb.ts` | `listAllRows` hygiene, `readEventConfigRow`, `StagedOperation`, `stageOperations` | 1, 3 |
| `src/lib/cache/reference-data.ts` (new) | Public catalog cache (pages), awards memo (handlers), invalidation | 6 |
| `src/app/api/vote/route.ts` | Vote critical path | 3, 4, 9 |
| `src/app/api/registration/bind/route.ts` | Bind critical path | 5 |
| `src/lib/audit/log.ts`, `src/lib/security/idempotency.ts` | Row builders for batched staging | 3 |
| `src/app/{page,projects/page,validate/page}.tsx` | Static, ISR and cached public pages | 6 |
| `src/app/api/{booths,admin/stats,history,cards/validate}/route.ts` | Lighter staff and public reads | 7 |
| `src/lib/appwrite/client.ts` | `createTrailingThrottle`, Realtime query filters | 8, 9 |
| `src/components/{exhibitor,admin,registration}/*` | Refresh discipline | 8, 9 |
| `src/components/public/*`, `src/components/ui/qr-scanner.tsx`, `src/lib/booths/programs.ts` | Bundle size | 10 |
| `appwrite.config.json`, `scripts/deploy-appwrite-functions.mjs` | Indexes, function event triggers | 2, 4 |
| `scripts/measure-route-js.mjs` (new) | Per-route gzip JS report from `.next` | 0, 10, 11 |
| `src/lib/test/test-*.ts` (new) | Round-trip and behavior tests | 1, 3, 5, 6, 7, 8, 9 |

---

### Task 0: Baseline on an isolated deployment

**Files:**
- Create: `scripts/measure-route-js.mjs`
- Create: `docs/perf/2026-12-baseline.md`

**Interfaces:**
- Produces: `node scripts/measure-route-js.mjs` prints one line per App Router page: gzip KB, raw KB, file count and route, read from `.next/server/app/**/page_client-reference-manifest.js` (`entryJSFiles`), sorted by gzip size.

- [ ] **Step 1: Write `scripts/measure-route-js.mjs`.** Walk `.next/server/app`, evaluate each `page_client-reference-manifest.js` with `self` mapped to an object, union `entryJSFiles`, sum `fs` sizes and `zlib.gzipSync` sizes. Also print `build-manifest.json` `rootMainFiles` gzip total as a "shared" line.
- [ ] **Step 2: Run it on a fresh build.** Run `npm run build` then `node scripts/measure-route-js.mjs`. Expected: `/validate/page` about 111 KB gz, `/projects/page` about 106 KB gz, matching the audit.
- [ ] **Step 3: Prepare an isolated Appwrite project.** With env pointing at a non-production project: `npm run tablesdb:setup`, `npm run tablesdb:seed`, `npx tsx scripts/prepare-stress-test.ts`. Deploy the current `Production` build to an isolated site.
- [ ] **Step 4: Run k6.** `k6 run -e BASE_URL=<isolated site URL> --summary-export=docs/perf/baseline-k6.json scripts/stress-test-prod.js`. Record p50 and p95 for `role_vote_duration`, `role_browse_duration`, `role_admin_duration` and `role_registration_duration`, plus the status counters. From the Appwrite console, record database reads and writes, function executions and Realtime messages for the run window.
- [ ] **Step 5: Clean up.** `npx tsx scripts/cleanup-stress-test.ts` against the isolated project.
- [ ] **Step 6: Write `docs/perf/2026-12-baseline.md`** with the numbers from Steps 2 and 4, labeled "isolated deployment", and fill in the p50/p95 row of the targets table above.
- [ ] **Step 7: Commit.** `git add scripts/measure-route-js.mjs docs/perf/ && git commit -m "chore(perf): add route JS report and record baseline"`

### Task 1: Request-path hygiene

**Files:**
- Modify: `src/lib/db/tablesdb.ts:386-420` (`listAllRows`), add `readEventConfigRow`
- Modify: every `tablesDB.listRows` call that does not read `.total` (`grep -rn "listRows" src/app src/lib --include=*.ts`, excluding `src/lib/test/`)
- Modify: `src/app/api/vote/route.ts:80-104`, `src/app/api/admin/config/route.ts:34-58`, `src/app/api/registration/bind/route.ts` (its `readEventConfig`): replace the three copies with `readEventConfigRow`
- Modify: `src/app/api/booths/route.ts:100-104`, `src/app/api/admin/stats/route.ts:40-44`: use `readEventConfigRow` instead of `listRows(limit 1)`
- Modify: `src/middleware.ts:36-62`
- Test: `src/lib/test/test-list-hygiene.ts`; add `"test:perf"` to `package.json` scripts running every `src/lib/test/test-*` file this plan creates

**Interfaces:**
- Produces: `LIST_PAGE_SIZE: number` (exported from `tablesdb.ts`); `readEventConfigRow(tablesDB: TablesDB, databaseId: string): Promise<EventConfigRow | null>` (getRow `'singleton'`, falling back to `listRows` with `Query.limit(1)` and `total: false` on 404, matching today's behavior).

- [ ] **Step 1: Probe the page-size ceiling.** Add `probeListLimit()` to `scripts/probe-tablesdb-capabilities.ts`: in its temporary database, list with `Query.limit(n)` for n in 500, 1000, 5000 and record the largest accepted. Run `npx tsx scripts/probe-tablesdb-capabilities.ts` against the isolated project. Set `LIST_PAGE_SIZE` to the largest accepted value up to 1000 (keep 100 if none passes).
- [ ] **Step 2: Write the failing test.** `test-list-hygiene.ts`, mocking `getTablesDB().listRows`:
  - `listAllRows` passes `total: false` on every page and includes `Query.limit(LIST_PAGE_SIZE)`.
  - With pages of `LIST_PAGE_SIZE` then 3 rows, it makes exactly 2 calls and passes `Query.cursorAfter(lastId)` on the second.
  - `readEventConfigRow` makes 1 `getRow` when the singleton exists, and `getRow` then `listRows` (with `total: false`) on 404.
  - Calling `middleware` twice with valid cookies calls `crypto.subtle.importKey` once (spy with `mock.method(crypto.subtle, 'importKey')`).
- [ ] **Step 3: Run and see it fail.** `npx tsx src/lib/test/test-list-hygiene.ts`. Expected: FAIL on `total: false`.
- [ ] **Step 4: Implement.** Add `total: false` in `listAllRows` and at each `listRows` site that does not read `.total`. Add `readEventConfigRow` and switch the callers. In `middleware.ts`, keep a module-level `Promise<CryptoKey>` keyed by the secret string and reuse it.
- [ ] **Step 5: Run and see it pass.** Run the test, then `npm run test:audit`, `npm run test:e2e:flow`, `npm run test:registration-gate`, then `npx tsc --noEmit`, `npm run lint -- --max-warnings=0` and `npm run build`. All must pass.
- [ ] **Step 6: Commit.** `git commit -m "perf(db): skip list totals, size list pages, share the event config read"`

### Task 2: Sort indexes

**Files:**
- Modify: `appwrite.config.json` (`votes` in `itech2027-core`, `registration_transactions`)

**Interfaces:**
- Produces: indexes `idx_votes_booth_scanned` (key, `["boothId","scannedAt"]`, `["ASC","DESC"]`) and `idx_reg_tx_user_created` (key, `["processedByUserId","$createdAt"]`, `["ASC","DESC"]`). `audit_logs` already uses `$createdAt` in a composite index, so the form is supported. Nothing is dropped.

- [ ] **Step 1: Add the two index entries.**
- [ ] **Step 2: Validate the JSON.** `node -e "JSON.parse(require('fs').readFileSync('appwrite.config.json','utf8'))"`. Expected: no output.
- [ ] **Step 3: Apply to the isolated project.** Run `npm run tablesdb:setup`; it reads `appwrite.config.json`. Expected: both indexes reach status `available` in the console. Applying to production is an owner step.
- [ ] **Step 4: Commit.** `git commit -m "perf(db): index booth vote history and cashier history sorts"`

### Task 3: Vote critical path, 16 sequential calls to 6

**Files:**
- Modify: `src/app/api/vote/route.ts`
- Modify: `src/lib/db/tablesdb.ts` (add `StagedOperation`, `stageOperations`)
- Modify: `src/lib/audit/log.ts` (extract `buildAuditLogRow`; `recordAuditLog` uses it)
- Modify: `src/lib/security/idempotency.ts` (extract `buildIdempotencyReceiptRow`; `stageIdempotencyReceipt` uses it)
- Modify: `scripts/probe-tablesdb-capabilities.ts`
- Test: `src/lib/test/test-vote-roundtrips.ts`

**Interfaces:**
- Consumes: `readEventConfigRow` (Task 1).
- Produces:
  - `type StagedOperation = { action: 'create' | 'update' | 'increment' | 'bulkCreate' | 'bulkUpdate'; tableId: string; rowId?: string; data: Record<string, unknown>; queries?: string[] }`. The exact action names and the `increment` payload are set by the Step 1 probe; update this block with the result before Step 3.
  - `stageOperations(tx: TablesDbTransactionContext, operations: StagedOperation[]): Promise<void>`: one `tx.tablesDB.createOperations({ transactionId: tx.transactionId, operations })` call, with `databaseId: tx.databaseId` added to each operation. It throws if `operations.length` exceeds 1,000.
  - `buildAuditLogRow(params: Omit<AuditLogParams, 'transactionId'>): { rowId: string; data: AuditLogRowData }`, where `rowId` comes from `ID.unique()`.
  - `buildIdempotencyReceiptRow(params: { scopedKey: string; requestFingerprint: string; responseStatus: number; body: object }): { rowId: string; data: { idempotencyKey: string; responseStatus: number; responseBody: string } }`.

- [ ] **Step 1: Probe batched staging on the isolated project.** Add `probeCreateOperations()`. In the temporary database, use one `createOperations` call to stage a create, an update and an integer increment, commit, and read back. Then stage a create whose `$id` already exists together with one other create, commit, and confirm that the commit fails and neither row exists (atomicity, Review Focus 2). Also try `bulkCreate` and `bulkUpdate` with queries (needed by Task 5). Record the accepted payload shapes in this plan.
  - Fallback if `createOperations` or `increment` is not accepted: probe staging the individual calls concurrently with `Promise.all` in one transaction and confirm atomicity the same way. Use that in `stageOperations` instead.
  - If neither is atomic, stop and report: the target becomes 10 calls, not 6.
- [ ] **Step 2: Write the failing test.** `test-vote-roundtrips.ts` follows the mock style of `test-vote-pre-db-auth.ts`. Set `APPWRITE_API_KEY` and `APPWRITE_ENDPOINT` to non-placeholder test values before importing the route, and mock every `getTablesDB()` method used. Track call depth with this rule:

  ```ts
  // A call's depth is one more than the deepest call that had finished when it started,
  // so calls issued together in Promise.all share a depth and sequential calls do not.
  let finishedDepth = 0;
  let maxDepth = 0;
  async function tracked<T>(result: () => T): Promise<T> {

    const depth = finishedDepth + 1;
    maxDepth = Math.max(maxDepth, depth);
    await new Promise((resolve) => setImmediate(resolve));
    finishedDepth = Math.max(finishedDepth, depth);
    return result();
  }
  ```

  Assertions:
  - (a) On the happy path, `maxDepth <= 6`.
  - (b) The users `getRow` is the only call at depth 1.
  - (c) A tampered QR makes zero database calls.
  - (d) With `isVotingOpen: false`, the response is 403 `VOTING_IS_CLOSED` and `createOperations` is never called.
  - (e) A stored receipt with a matching fingerprint returns its body, and nothing is staged.
  - (f) A stored receipt with a different fingerprint returns 409 `IDEMPOTENCY_KEY_CONFLICT`, and nothing is staged.
  - (g) Exactly one `createOperations` call with 5 operations: the stub update to `REDEEMED`, the vote create with `rowId === stub.$id`, the tally increment (or a create when the tally `getRow` 404s), the idempotency create and the audit create.
  - (h) With `mock.method(TablesDB.prototype, 'createRow', () => new Promise(() => {}))` hanging the broadcast, the POST still resolves 200.
- [ ] **Step 3: Run and see it fail.** `npx tsx src/lib/test/test-vote-roundtrips.ts`. Expected: FAIL (a), depth 16.
- [ ] **Step 4: Implement.** Keep everything before and including `getCurrentUser()` and the booth rate check unchanged. Inside `runTablesDbTransaction`:
  - Wave A: `Promise.all([readIdempotencyReceipt(...), readEventConfigRow(...), stub listRows (total: false), booth getRow])`. This removes the pre-transaction receipt read. Keep today's decision order: replay, voting closed, stub missing, redeemed (reuse the wave A receipt), not activated.
  - Wave B: `Promise.all([card getRow, award getRow by stub.awardId, tally getRow by deriveTallyRowId(boothId, stub.awardId)])`. When `stub.awardId` is null, resolve the award by slot first and then read the tally (one extra wave, rare).
  - Then one `stageOperations` call with the 5 operations.
  - After the commit, `void broadcastVoteEvent(...)` (it is awaited today). The broadcast functions already catch their own errors.
- [ ] **Step 5: Run and see it pass.** Run the new test, `npx tsx src/lib/test/test-vote-pre-db-auth.ts`, `npx tsx src/lib/test/test-adversarial-voting-invariants.ts`, `npm run test:crypto`, `npm run test:e2e:flow` and `npm run test:audit`, then tsc, lint and build. All must pass.
- [ ] **Step 6: Commit.** `git commit -m "perf(vote): parallel precondition reads and one batched staging call"`

### Task 4: Stop the leaderboard snapshot fan-out

**Files:**
- Modify: `src/app/api/vote/route.ts:34,507` (remove `triggerLeaderboardSnapshot`)
- Modify: `src/lib/appwrite/server.ts:270-290` (remove `triggerLeaderboardSnapshot` once `grep -rn triggerLeaderboardSnapshot src` shows no callers)
- Modify: `appwrite.config.json:471` (`events: []` for `compute-leaderboard-snapshot`)
- Modify: `scripts/deploy-appwrite-functions.mjs:218` (`events: []`)
- Modify: `repository_map.md:65` and the OI-1 row in `.agents/README.md`: `leaderboard_cache` is no longer refreshed; deletion is pending D3
- Keep: `functions/compute-leaderboard-snapshot/` (deleting it needs `CONFIRM`, D3)

**Interfaces:** none.

- [ ] **Step 1: Make the edits.**
- [ ] **Step 2: Verify.** `grep -rn "triggerLeaderboardSnapshot\|votes.rows.\*.create" src scripts appwrite.config.json` returns nothing outside `src/lib/test/`. Then run `npx tsx src/lib/test/test-adversarial-websocket-schemas.ts`, `npm run test:ws`, tsc, lint and build. All must pass.
- [ ] **Step 3: Deploy check (owner).** After `npm run deploy:functions`, the Appwrite console shows no event triggers on `compute-leaderboard-snapshot`, and the k6 run shows zero executions of it.
- [ ] **Step 4: Commit.** `git commit -m "perf(functions): stop recomputing an unread leaderboard cache on every vote"`

### Task 5: Registration bind critical path

**Files:**
- Modify: `src/app/api/registration/bind/route.ts:191-380`
- Test: `src/lib/test/test-bind-roundtrips.ts`

**Interfaces:**
- Consumes: `readEventConfigRow` (Task 1); `stageOperations`, `StagedOperation`, `buildAuditLogRow`, `buildIdempotencyReceiptRow` (Task 3).

- [ ] **Step 1: Write the failing test.** Reuse the depth tracker from Task 3. Assertions:
  - A 3-card bind has `maxDepth <= 6`: user, create transaction, wave A, wave B, staging, commit.
  - With registration closed, nothing is staged.
  - When one card is already `ACTIVATED` and no receipt exists, nothing is staged.
  - Exactly one staging call. It carries the transaction row, the card activation rows with `$id === card.$id`, the card and stub status updates, the demographic increments (or create), the idempotency receipt and the audit row.
  - The total staged row count is at most 1,000 for the largest quantity the request schema allows. Read that maximum from the route's Zod schema; do not assume it.
- [ ] **Step 2: Run and see it fail.** `npx tsx src/lib/test/test-bind-roundtrips.ts`. Expected: FAIL on depth.
- [ ] **Step 3: Implement.**
  - Wave A: `Promise.all` of `readEventConfigRow`, all card-serial chunks and the demographic `getRow`.
  - Wave B: all stub chunks in parallel.
  - Then one `stageOperations` call using the `bulkCreate` and `bulkUpdate` shapes from the Task 3 probe.
  - Keep the `replay`, `closed`, missing-card and concurrency-conflict outcomes and error codes exactly as they are.
- [ ] **Step 4: Run and see it pass.** Run the new test, `npm run test:registration-gate`, `npx tsx src/lib/test/test-adversarial-pos-concurrency.ts`, `npm run test:e2e:flow`, then tsc, lint and build.
- [ ] **Step 5: Commit.** `git commit -m "perf(registration): parallel bind reads and one batched staging call"`

### Task 6: Cached public catalog and static public pages (resolves OI-11)

Read `.agents/rules/ui-ux.md` and run the anti-slop 4-pass gate on the degraded state before finishing.

**Files:**
- Create: `src/lib/cache/reference-data.ts`
- Modify: `src/app/page.tsx`, `src/app/projects/page.tsx`, `src/app/validate/page.tsx`
- Modify (call `invalidateReferenceData()` after a successful commit): `src/app/api/admin/booths/route.ts`, `src/app/api/admin/programs/route.ts`, `src/app/api/admin/config/route.ts` (award title updates), `src/app/api/exhibitor/booth/route.ts`
- Modify: `src/app/api/cards/validate/route.ts:244` (`getAwardsCached`)
- Modify: `.agents/README.md` (remove the OI-11 row once verified)
- Test: `src/lib/test/test-reference-cache.ts`

**Interfaces:**
- Produces:
  - `PUBLIC_CATALOG_TAG = 'public-catalog'`.
  - `interface PublicCatalog { booths: BoothRow[]; activeAwards: AwardRow[]; activePrograms: AcademicProgramRow[] }`.
  - `readPublicCatalog(): Promise<PublicCatalog>`: wraps `unstable_cache` with `tags: [PUBLIC_CATALOG_TAG]` and `revalidate: 300`. Pages only: `unstable_cache` throws outside a Next request scope (`next/dist/server/web/spec-extension/unstable-cache.js:61`).
  - `getAwardsCached(): Promise<AwardRow[]>`: a module-level memo with a 30 s TTL, safe in Route Handlers and tsx tests. Display only: the vote path keeps reading awards live.
  - `invalidateReferenceData(): void`: clears the memo, then calls `revalidateTag(PUBLIC_CATALOG_TAG, 'max')` inside `try/catch` with `console.warn`. This is the Gate 3 best-effort side effect after a commit; `revalidateTag` throws outside a request scope (`revalidate.js:102`).

- [ ] **Step 1: Write the failing test** `test-reference-cache.ts`, mocking `listRows` and using `mock.timers` for `Date`:
  - Two calls to `getAwardsCached()` make 1 list call.
  - After `invalidateReferenceData()` there is a second call.
  - After advancing 30,001 ms there is a third call.
  - `invalidateReferenceData()` does not throw outside a request scope.
- [ ] **Step 2: Run and see it fail.** `npx tsx src/lib/test/test-reference-cache.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the module and pages.**
  - `/`: remove `force-dynamic`, add `export const revalidate = 300`, and derive the summary from `readPublicCatalog`. Keep the existing last-good fallback.
  - `/validate`: remove `export const dynamic`.
  - `/projects`: keep it dynamic (it reads `searchParams`). Read through `readPublicCatalog` inside `try/catch` with a module-level last-good value. With no data at all, render an unavailable state at status 200 that says what happened and what to do, per Rule 14: "Projects can't load right now. Refresh in a minute." with a Refresh link.
  - Add `invalidateReferenceData()` after each successful commit in the four mutation routes.
- [ ] **Step 4: Run and see it pass.** Run the new test, `npx tsx src/lib/test/test-booth-programs.ts`, `npx tsx src/lib/test/test-exhibitor-m3.ts`, `npx tsx src/lib/test/test-card-validator.ts`, then tsc and lint.
- [ ] **Step 5: Check the route table.** `npm run build`. Expected: `/validate` is static, `/` is ISR with a 5 m revalidate, and `/projects` is dynamic. Prerendering `/` at build reads the database; if the build environment cannot reach it, the last-good fallback is baked in until the first revalidation. Check the build log.
- [ ] **Step 6: Check the degraded state.** `npm run dev` with `APPWRITE_ENDPOINT` pointed at an unreachable host. `/`, `/projects` and `/validate` return 200, and `/projects` shows the unavailable state with no horizontal overflow at 360 px (browser pane, mobile preset). Then `npm run test:e2e:browser`.
- [ ] **Step 7: Commit.** `git commit -m "perf(public): cache the catalog, prerender static pages, add degraded projects state"`

### Task 7: Lighter staff and public read endpoints

**Files:**
- Modify: `src/app/api/booths/route.ts`, `src/app/api/admin/stats/route.ts`, `src/app/api/history/route.ts`
- Test: `src/lib/test/test-staff-reads.ts`

**Interfaces:**
- Consumes: `getAwardsCached` (Task 6), `readEventConfigRow` (Task 1).
- Produces: `GET /api/admin/stats` adds `config.isRegistrationOpen: boolean`. Task 8 relies on this field, and it is the only response-shape change.

- [ ] **Step 1: Probe aggregates.** In `scripts/probe-tablesdb-capabilities.ts`, test `Query.sum('quantityBought')` and `Query.count()` on a temporary table. Record whether Appwrite Cloud accepts them; the SDK has them, but server support is `UNVERIFIED`.
- [ ] **Step 2: Write the failing test** `test-staff-reads.ts`:
  - Exhibitor `GET /api/booths` with a warm awards memo makes at most 5 Appwrite calls: user, config, booth, tallies, recent votes.
  - Its JSON keys equal today's keys.
  - The recent-votes `listRows` uses `Query.select` with only `$id`, `$createdAt`, `stubSerial`, `awardId`, `awardTitle` and `scannedAt`.
  - Admin stats returns `config.isRegistrationOpen`.
  - Cashier `GET /api/history` lists display rows with `Query.limit(100)` in one call.
- [ ] **Step 3: Run and see it fail.**
- [ ] **Step 4: Implement.**
  - booths: use `getAwardsCached`, select only the needed vote columns, `total: false`.
  - stats: add `isRegistrationOpen`; tallies use `Query.select(['boothId','awardId','voteCount'])`.
  - history, cashier branch: one `listRows` with limit 100 for display. Compute totals with aggregates if Step 1 passed; otherwise use `listAllRows` with `Query.select(['quantityBought'])`.
  - history, exhibitor branch: use `getAwardsCached`.
- [ ] **Step 5: Run and see it pass.** Run the new test, `npx tsx src/lib/test/test-exhibitor-m3.ts`, `npx tsx src/lib/test/test-cards-admin.ts`, `npm run test:audit`, then tsc, lint and build.
- [ ] **Step 6: Commit.** `git commit -m "perf(api): lighter booth, stats and history reads"`

### Task 8: Client refresh discipline

Read the mobile-web-ui skill and `.agents/rules/ui-ux.md`. No visual change is intended.

**Files:**
- Modify: `src/lib/appwrite/client.ts` (add `createTrailingThrottle`)
- Modify: `src/components/exhibitor/mobile-scanner.tsx`, `src/components/admin/live-leaderboard.tsx`, `src/components/admin/audit-trail-card.tsx`, `src/components/registration/registration-counter.tsx`
- Create: `src/lib/scanner/apply-vote-to-tally.ts`
- Test: `src/lib/test/test-scanner-tally.ts`

**Interfaces:**
- Consumes: `config.isRegistrationOpen` from stats (Task 7).
- Produces:
  - `createTrailingThrottle(task: () => Promise<void> | void, intervalMs: number): { schedule: () => void; cancel: () => void }`.
    - The first `schedule()` runs the task at once.
    - Further calls inside `intervalMs` collapse into one run at the end of the window.
    - A run never starts while the previous run's promise is pending; it waits and then runs once.
  - `applyVoteToTally(tally: ScopedBoothTally, vote: { awardTitle: string; slotNumber: number; stubSerial: string; scannedAt: string; totalVotesForAward: number }): ScopedBoothTally`: a pure function. It sets the matching award count to `totalVotesForAward` (adding the award entry if absent), recomputes `totalVotes` as the sum of award counts, and prepends the scan to `recentScans`, keeping at most 100. Move the `ScopedBoothTally` type there.

- [ ] **Step 1: Write the failing test** `test-scanner-tally.ts`.
  - With `mock.timers`, 10 `schedule()` calls over 2.9 s at a 3,000 ms interval run the task exactly twice (t=0 and t=3000).
  - A task that is still pending at window end delays the trailing run until it settles.
  - `applyVoteToTally` on a tally of `{ People's Choice: 2 }` with `totalVotesForAward: 3` gives a count of 3 and `totalVotes` of 3, and does not mutate its input.
  - Applying a vote, then replacing state with a server tally, yields exactly the server tally (Review Focus 5).
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Implement.**
  - Scanner: on vote success, `setBoothData(prev => prev && applyVoteToTally(prev, data))` and do not refetch at once. The own-booth Realtime event calls `reconcile.schedule()`, a throttled `fetchBoothTally` at 3,000 ms. Poller: `initialIntervalMs: 15000`, `maxIntervalMs: 60000`.
  - Leaderboard: replace the 250 ms debounce with `createTrailingThrottle(fetchStats, 3000)`, drop the `/api/admin/config` fetch, and read `isRegistrationOpen` from stats.
  - Audit trail and registration counter: route Realtime-triggered refreshes through a 3,000 ms throttle.
- [ ] **Step 4: Run and see it pass.** Run the new test, `npm run test:ws`, tsc, lint and build. Then `npm run test:e2e:browser`, and exercise `/exhibitor` and `/admin` at 360 px and 1280 px in the dev server: a scan updates the tally at once, and the leaderboard refreshes within 3 s.
- [ ] **Step 5: Commit.** `git commit -m "perf(ui): optimistic booth tally and throttled dashboard refreshes"`

### Task 9: Realtime fan-out

**Files:**
- Modify: `src/lib/appwrite/client.ts:145-443` (an optional `queries` argument; the subscription cache is keyed by channel plus queries)
- Modify: `src/app/api/vote/route.ts:489-494` (remove the per-vote `broadcastAuditEvent`)
- Modify: `src/components/admin/audit-trail-card.tsx` (also refresh, throttled, on vote events)
- Modify: `src/components/exhibitor/mobile-scanner.tsx` (subscribe to votes with `Query.equal('boothId', id)`)
- Modify: `scripts/probe-tablesdb-capabilities.ts`

**Interfaces:**
- Consumes: `createTrailingThrottle` (Task 8).
- Produces: `subscribeToVoteEvents(onVoteUpdate, options?: { boothId?: string })`. The `subscribeToSystemEvents` helpers pass `Query.equal('eventType', expectedEventType)`.

- [ ] **Step 1: Probe query filters.** Open two browser-SDK subscriptions on the isolated project's `votes` broadcast table, one filtered by `boothId = A`. Write rows for A and B. Expected: the filtered subscriber receives only A. If it receives both, skip the filter changes, keep the audit-broadcast removal, and raise D4.
- [ ] **Step 2: Write the failing test.** Extend `src/lib/test/test-websocket-integration.ts`, which already mocks `Client.prototype.subscribe`:
  - Two listeners with identical queries share one raw subscription.
  - Different queries open two.
  - A vote POST no longer writes a `system_events` row.
- [ ] **Step 3: Run and see it fail.** `npm run test:ws`.
- [ ] **Step 4: Implement.** This narrows delivery only. Rows stay public and OI-1 is unchanged; do not edit OI-1.
- [ ] **Step 5: Run and see it pass.** `npm run test:ws`, `npx tsx src/lib/test/test-adversarial-websocket-schemas.ts`, then tsc, lint and build.
- [ ] **Step 6: Commit.** `git commit -m "perf(realtime): filter subscriptions server-side and drop per-vote audit broadcasts"`

### Task 10: Client bundle diet

Read `.agents/rules/ui-ux.md` Rule 13 and run the anti-slop gate. No visual change is intended.

**Files:**
- Modify: `src/lib/booths/programs.ts` (constant only, no zod); `src/app/api/admin/booths/route.ts:21,35` (`z.enum(BOOTH_PROGRAM_CODES)` defined locally)
- Modify: `src/components/ui/qr-scanner.tsx`, `src/lib/scanner/decode-image.ts` (`const { default: jsQR } = await import('jsqr')` on first frame and first image decode)
- Create: `src/components/public/motion-provider.tsx` (`'use client'`, `LazyMotion features={domAnimation} strict`)
- Modify: the 8 public components importing `motion` (`motion.` becomes `m.`); wrap the client islands on `/`, `/projects`, `/validate` and `/login` in the provider. No public component uses `layout` or `layoutId` (grep), so `domAnimation` suffices.

**Interfaces:** none new beyond `MotionProvider({ children }: { children: React.ReactNode })`.

- [ ] **Step 1: Record the before numbers.** `npm run build && node scripts/measure-route-js.mjs`.
- [ ] **Step 2: Make the three changes.** `strict` mode throws at runtime if any `motion.` component remains inside the provider, which catches misses.
- [ ] **Step 3: Verify the numbers.** Rebuild and rerun the report. Expected: `/validate` at most 65 KB gzip, `/projects` at most 80 KB, `/exhibitor` at most 105 KB. Make sure no zod chunk appears in the `/projects` file list.
- [ ] **Step 4: Verify behavior.** `npm run test:e2e:browser`. In the dev server at 360 px, then 1280 px: the hero, card tilt, prize wheel and menu animate as before; with reduced motion emulated they do not; the camera scans a QR on `/validate`; image upload decodes. Then `npx tsc --noEmit` and `npm run lint -- --max-warnings=0`.
- [ ] **Step 5: Commit.** `git commit -m "perf(client): drop zod from public bundle, lazy-load jsQR, use LazyMotion"`

### Task 11: Re-measure, document, release

**Files:**
- Create: `docs/perf/2026-12-results.md`
- Modify: `repository_map.md` (add `src/lib/cache/`, `scripts/measure-route-js.mjs`, the leaderboard function status), `TECHSTACK.md` wherever it describes the leaderboard function as live, `.agents/README.md` (OI-11 removed in Task 6; OI-1 note from Task 4)
- Release entry and version per `.agents/skills/versioning/SKILL.md`

- [ ] **Step 1: Re-run the Task 0 harness.** Same isolated setup, same k6 script and parameters, the same Appwrite console metrics, and `node scripts/measure-route-js.mjs`.
- [ ] **Step 2: Write `docs/perf/2026-12-results.md`.** A before/after table for every row of the targets table, labeled isolated deployment. Mark any metric that missed its target and state why.
- [ ] **Step 3: Run the full checks.** `npx tsc --noEmit`, `npm run lint -- --max-warnings=0`, `npm run build`, `npm run test:crypto`, `npm run test:pdf`, `npm run test:e2e:flow`, `npm run test:registration-gate`, `npm run test:ws`, `npm run test:audit`, `npm run test:perf`, `npm run test:e2e:browser` and `git diff --check`. All must pass.
- [ ] **Step 4: Update the docs and add the release entry.**
- [ ] **Step 5: Commit.** `git commit -m "docs(perf): record results and update maps"`

## Not in this plan

- Moving the `/projects` `?view=` switch into static segments so the page can be prerendered. Do it only if Task 11 shows `/projects` server render time still matters once its data is cached.
- Multi-process Node or a different start command. Appwrite Sites owns the runtime command; the plan is I/O-bound work that one Node process handles well.
- PDF generation speed: not on the event-day path.
