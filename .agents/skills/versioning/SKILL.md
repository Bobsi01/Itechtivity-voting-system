---
name: versioning
description: >-
  Procedure for the 3-tier V<major>.<minor>.<patch> release scheme with points-based patch
  increments, release record entries in src/lib/version/releases.ts, and contributor
  attribution. Use when planning a release, scoring a pull request, or publishing a release
  entry to the in-app notification system. Do not use for Git branching, database migrations,
  or npm dependency versions.
---

# Versioning Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

## 1. The three tiers

Format: `V<major>.<minor>.<patch>` (each part may be any number of digits, for example `V2.10.45`).

| Tier | Example bump | Scope | Who decides | Resets |
|---|---|---|---|---|
| Major production release | `V0.9.42 -> V1.0.0` | Event deployment milestones, platform paradigm shifts | Repository owner only (`@ItsMeYourNightmare`); no contributor or pipeline may bump it | minor and patch to 0 |
| Major system update | `V1.0.18 -> V1.1.0` | New portal subsystems, significant protocol or architecture changes | Merged PR with owner approval | patch to 0 |
| Patch | `V1.0.33 -> V1.0.52` | Features, adjustments, performance work, fixes | Points scored per PR | none |

## 2. Patch arithmetic

**New patch = previous patch + sum of the points of every `minorChanges` item in the release.** Example from `releases.ts`: `V1.0.33` plus items totalling 19 points gives `V1.0.52`.

Each change item scores 1 to 5 points:

| Points | Bug fix | Feature or adjustment |
|---|---|---|
| 1 | Typo, label alignment, formatting | Helper utility, small styling polish, new config flag |
| 2 | Missing error toast, secondary validation, console warning | Reusable component, filter dropdown, confirmation dialog |
| 3 | Scanner decoding edge case, modal desync, broken pagination | New Route Handler, CSV export, live status indicator |
| 4 | Race condition, idempotency collision, session refresh timeout | Realtime channel listener, scanner mode, PDF calibration page |
| 5 | Token bypass, double-spend, permission isolation fix | Whole subsystem (notification center, presentation stage) |

Contributors claim points in `.github/pull_request_template.md`; the owner confirms them.

## 3. Publishing a release

Types and helpers live in `src/lib/version/releases.ts` (`VersionRelease`, `MinorChangeItem`, `ContributorItem`, `SYSTEM_RELEASES`, `getLatestRelease`, `getAllReleases`, `getReleaseByVersion`).

1. Prepend a `VersionRelease` to `SYSTEM_RELEASES` with `isLatest: true`; set the previous latest entry to `isLatest: false`.
2. Check the arithmetic in section 2 against the previous entry.
3. Set `"version"` in `package.json` to the same number without the `V` (`"1.0.52"` for `V1.0.52`).
4. List every contributor as `{ name, githubUsername, role? }` (username without `@`). The UI links each to `https://github.com/<username>` with a monochrome GitHub icon inside a 44px anchor.
5. Check rendering in `src/components/notifications/notification-bell.tsx`, `src/components/notifications/version-update-modal.tsx`, and `src/app/notifications/page.tsx`.
6. Run `npx tsc --noEmit` and `npm run lint -- --max-warnings=0`.
