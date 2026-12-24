# Full Event Lifecycle QA Plan

> **For agentic workers:** run this in the main session with the `operator` skill, then `superpowers:systematic-debugging` and `superpowers:test-driven-development` for Round 2. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take one freshly seeded event from booth setup to the awards stage, by hand, on a phone and on a 1080p desktop. Audit first; then verify, fix and retest until clean.

**Start:** 24 December 2026, 3:00 AM Philippines time. Unattended: ask nothing, choose the safe option, and write down what was skipped.

**Setup:** Appwrite 2.8.0 in local Docker, production build of the app on `http://localhost:3211`, isolated Chrome.

**Baseline:** branch `fix/qa-2026-12-23`, commit `63396e2`, V1.0.111. All 55 bugs from 23 December were retested as fixed there, so any that return are regressions.

## Global constraints

- Local only. The project must be `itechtivity-2027-local` at `http://localhost/v1`. `.env` and `.env.bas` point at Appwrite Cloud: never use `--live`, and never run a deploy script.
- Round 1 is audit only: no edits under `src/`, `scripts/`, `functions/` or config.
- No push, pull request, merge or deploy. Fixes are committed only to a new local branch, `fix/qa-2026-12-24`.
- Delete nothing: no database, bucket, container or volume. "Fresh" means a new database beside the old one.
- Leave these for Daniel instead of changing them: signing algorithms, RBAC, table permissions, dropping tables or indexes, new unauthenticated endpoints, new dependencies, and anything listed under Open issues in `.agents/README.md`.
- Test passwords are generated for this run, kept only in the gitignored `secrets.env`, and never printed in chat or reports.
- No emojis or em dashes. Reports are Markdown.
- Subagents run on Sonnet: medium effort to test, high to verify and fix.
- RAM is tight (13.9 GB total, 2.4 GB free with Appwrite running). Run one tester at a time with one Chrome open. Only stage 7 may open two. Never stop programs this run did not start.

## Browser

Isolated Chrome through `.operator-qa/tools/pw.sh`, one real user action per call. It saves downloads to `Downloads/itech-qa-20261224/` without asking and writes screenshots to files. The built-in browser is the fallback; it cannot save screenshots as files.

The wrapper uses Microsoft's Playwright command line, which the `operator` skill normally bans. It is used here because Daniel asked for isolated Chrome with automatic downloads. The skill's other rules stay: no scripted flows, no JavaScript to click or fill, no API or database shortcuts. The report must state this.

| View | Size |
|---|---|
| Phone (first, full depth) | 360x800 at 3x, a 1080x2400 screen. Spot checks at 430x932 |
| Desktop | 1920x1080 |

Tested at 1:36 AM: the phone window opens and saves its files without a prompt. The page renders at 3x, but the saved screenshot was 360x800 pixels. In Task 0, check `screenshot --help` for a full-resolution option; if there is none, zoom in on small details before judging them.

## Files

Run folder: `.operator-qa/20261224-0300/` (gitignored)

| File | Purpose |
|---|---|
| `RUN_STARTED` | Shows the run has begun, so a restart resumes instead of starting over |
| `STATUS.md` | Updated after every stage, so an interrupted run can resume |
| `secrets.env` | This run's `STAFF_*_PASSWORD` values |
| `ledger.md` | Every card and stub: allotted to, sold, voted, voided, expected totals |
| `TESTER_BRIEF.md` | Rules for testers, based on `.operator-qa/20261223/TESTER_BRIEF.md` |
| `findings/<stage>.md`, `operator-screenshots/` | Evidence |
| `operator-qa-report.md` | Final report |

## Review focus

Likely to hurt someone at the event, and not covered by earlier runs:

1. A booth uploads a WEBP or SVG logo. The upload accepts both, but the PDF prints only PNG and JPEG. Expected: a warning, or the logo prints. (Stages 1 and 2)
2. A booth or logo is edited after cards are printed. Expected: old batches still download as printed. (Stage 2)
3. Batch numbers restart at 1 while old PDFs remain in the shared bucket and `storage/private-pdfs`. Expected: never an old PDF. (Stage 2)
4. A 140-card batch, the largest allowed. Expected: it finishes, with progress shown on a phone. (Stage 2)
5. Two booths swap places while screens are open. Expected: admin standings reorder without a reload. (Stage 7)

---

## Task 0: Preflight (coordinator)

- [ ] Create the run folder and `RUN_STARTED`. Confirm `git status` shows nothing except this plan.
- [ ] If Docker is down, start Docker Desktop, then run `docker compose start` in `C:\Users\Daniel\appwrite-local\appwrite`. The containers do not restart by themselves. Pass: `http://localhost/v1/health/version` returns 200.
- [ ] Generate four random passwords of 20 characters into `secrets.env`.
- [ ] Set in the shell: the four passwords, and `APPWRITE_CORE_DATABASE_ID=itech2027-core-qa1224`. Run `npm run tablesdb:seed`. Pass: the output names project `itechtivity-2027-local` and creates the new database, 52 booths and 5 accounts. Stop if any other project is named.
- [ ] With the same variables, run `npm run build` (after the seed, because public pages are saved at build time), then `npx next start -p 3211` as a background task.
- [ ] Sign in once as admin on phone size, take a screenshot and download one CSV. Pass: both files exist.
- [ ] Make test logos (PNG, JPEG, WEBP, SVG, one over 3 MB, one text file renamed `.png`) in the run folder.

Notes: the realtime database and storage buckets are shared with earlier local runs, so old files there are not findings by themselves. Sign-in allows 5 attempts per 2 minutes for the whole laptop; wrong passwords are tried only in stage 9.

## Task 1: Round 1, audit only

Stages run in this order because each needs the one before. Every stage is done on the phone first, then its main path again on desktop, each with its own cards. Try valid, empty, wrong and boundary input, and reload to confirm data was saved.

| # | Role | What is done | Must be true |
|---|---|---|---|
| 0 | Admin | Set up "before the event": registration paused, voting frozen, awards unlocked. Edit award titles, then lock them | A sale and a vote are both refused with a clear message. Duplicate titles are refused. Locked titles cannot be edited |
| 1 | Admin, exhibitors CS-01 and CS-02 | Edit booth title, description, team, category, map position and logo. Try each logo file. Add a co-exhibitor | Changes show on `/projects`, the floor map and the booth's own page. CS-01 cannot see or edit CS-02 |
| 2 | Production | Print a batch of 28, then 140. Try 0, 5 and 144. Preview, search, download | The PDF shows the new CS-01 and CS-02 names and logos. Each card has CS-01 to CS-52 once and six stubs. Serials and PINs are readable |
| 3 | Admin | Unlock and start: open registration and voting | Desk and booth screens already open update without a reload |
| 4 | Registration | Sell single cards and a range to all four buyer types: cash, GCash, free. Receipt, history, desk totals. Try sold, unknown and stub codes | Each card sells once. Totals match the ledger. An unsold card cannot vote |
| 5 | Exhibitors | Record votes by typed code, photo upload and simulated camera, across all six awards | Each stub counts once and is tied to that booth. Repeats, unsold and altered codes are refused |
| 6 | Visitor and staff | Check cards at `/validate` and in the admin card inspector: unsold, sold, partly voted, fully voted, voided, fake | Both screens agree with each other and with the ledger |
| 7 | Exhibitor and admin, two windows | CS-02 leads, then CS-01 overtakes, then a tie | The booth's count rises live. Admin standings reorder live. Ties share a rank |
| 8 | Admin | Void a card, freeze during voting, pause during a sale, download all CSVs, read the audit trail, run the awards presentation | Winners, CSVs and ledger agree exactly. Every admin action is logged |
| 9 | All | Every role against every page, sign-out, expired and wrong sign-ins, lockout, offline and reconnect | No role reaches another's data. Every failure says what to do next |

Booths see their own vote count. Rankings appear only in the admin standings and the presentation. Record this as a product question, not a bug.

- [ ] Run stages 0 to 9. After each, compare the app with `ledger.md`, update `STATUS.md`, and read the server log for errors.

**UI review, on every screen in every stage:** judge against `.agents/rules/ui-ux.md` rules 1 to 14, then give each screen a short verdict on clarity, hierarchy, spacing, readability and consistency. On phones check: main action within thumb reach, 44px targets, 16px inputs, no sideways scrolling, nothing hidden by the keyboard, sticky bars or toasts, no clipped text, and whether a tired volunteer would know what to do next. Label opinions separately from bugs.

**A bug needs:** two reproductions from a clean state, a screenshot that shows it, steps, expected and actual results, and the cause as `file:line` or "cause not found".

## Task 2: Verify the findings

- [ ] The coordinator reproduces every Critical and High finding.
- [ ] One `operator-qa-verifier` does its blind pass on the raw evidence only, then checks the draft findings.
- [ ] Drop rejected findings, correct revised ones, add missed ones. Write the Round 1 section of the report before any code changes.

## Task 3: Round 2, fix loop

- [ ] Create `fix/qa-2026-12-24` from the current branch.
- [ ] Fix verified bugs from Critical down to Low, one fixer at a time. Read the matching rule files first and check all callers. Each logic bug gets a failing test first. Follow the `versioning` skill, one commit per related group.
- [ ] UI opinions are not fixed unless they break a written UI rule. List them for Daniel.
- [ ] Run the checks in the AGENTS.md table for what changed, plus `npx tsc --noEmit`, `npm run lint -- --max-warnings=0` and `npm run build`. Suites that write to the database run one at a time without `APPWRITE_CORE_DATABASE_ID`, so they use the older local database and leave this run's totals alone.
- [ ] Rebuild and restart. A fresh verifier gets only the reproduction steps, not what was changed, and retests on both sizes. Then repeat one short pass: print, sell, vote, rank, check.
- [ ] Anything that fails, or any new bug, goes back to the top of this task. Stop when a round is clean or after three rounds, and report whatever is left as open.

## Task 4: Report and clean up

- [ ] Write `operator-qa-report.md`: result, bugs by severity with status, UI verdict per screen, exact check results, decisions for Daniel, what was not tested, and test data left behind.
- [ ] Stop the app server and close Chrome. Leave the local databases, downloads and Appwrite as they are.

## If something goes wrong

| Problem | Do this |
|---|---|
| Appwrite will not start | Try twice, then write the reason in `STATUS.md` and stop. Never switch to Cloud |
| Under 1 GB of free RAM | Close Chrome between stages. Do not stop other programs |
| A stage is blocked by a bug | Record it as Critical, continue with every stage that does not need it |
| A permission is refused | Skip that step, record it, continue |
| The run is interrupted | Resume from `STATUS.md` |

## Not covered

Real phones, real cameras, venue lighting, paper printing, Appwrite Cloud, Appwrite Functions and Event Performance Mode, which needs a hosted site.
