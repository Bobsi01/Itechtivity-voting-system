# Staff and booth portal redesign

Date: 2026-12-10. Branch: `feat/staff-ui-redesign` (cut from `Production`, no commits yet). Status: plan, revised against the updated `ui-ux.md`, `web-design`, `mobile-web-ui` and `anti-slop` files; awaiting owner approval.

## Context

The public pages (`/`, `/projects`, `/validate`) were rebuilt in the printed-card language (PR #15 to #17). Every signed-in surface still looks like the old grey wireframe, so the product feels like two apps. The owner asked for the staff side, for every role, to use the same style and palette as the landing page.

Signed-in surfaces in scope:

| Route | Roles | Surface mode | Main components |
|---|---|---|---|
| `/login` | everyone | Operate | `src/app/login/page.tsx` |
| `/admin` | ADMIN | Operate | `admin-workspace.tsx` plus 9 cards in `src/components/admin/` |
| `/production` | PRODUCTION, ADMIN | Operate | `src/components/production/*` |
| `/registration` | REGISTRATION, ADMIN | Operate | `registration-counter.tsx` |
| `/exhibitor` | EXHIBITOR, ADMIN | Operate | `mobile-scanner.tsx`, `booth-configuration.tsx` |
| `/notifications` | everyone | Read | page plus `notification-bell.tsx`, `version-update-modal.tsx` |
| `/presentation` | ADMIN (projector) | Stage | `awards-stage.tsx` |
| shared | all | - | `src/components/ui/*` (`qr-scanner`, `simple-select`, `searchable-program-picker`) |

No API, schema, auth, permission, or data-flow change. Component logic stays as is; only markup and classes move.

## What the updated rules require (and where this plan lands)

| Rule or skill | Current text | Consequence for this plan |
|---|---|---|
| ui-ux Rule 2 | Staff portals and `/presentation` are light monochrome. The print palette is an owner-approved exception for `/`, `/projects`, `/validate` only, with tokens defined only in `public-theme.module.css`. | This redesign needs the exception extended to the staff portals, `/notifications` and `/presentation`. The owner's request is the explicit ask Rule 2 allows; Step 0 records it in the rule before any code changes. |
| Rule 2, token clause | Fills only from the tokens, never raw hex or Tailwind hues in components; one file to re-skin. | No new hex anywhere. Staff code uses the same tokens from the same file, through `bg-(--spot)` style Tailwind classes. The previous plan's hex values in `globals.css` are dropped. |
| Rule 2, allowed fills | Spot primary action, booth stickers, current-step marker, card and stub status chips, field or ink bands with card or on-field text. | Staff pages use exactly these: one spot action per view, booth stickers, field masthead and sidebar, the active-tab marker. Nothing else gets a fill. |
| Rule 2, status | A status is never color alone; transient messages use an ink outline, not a fill. | Scan results, bind results and toasts carry a word plus icon, with an ink (or field) outline. This settles the old "scan outcome color" question: no red token, no filled banners. |
| Rule 3 | `radial-gradient` allowed only as a shape mask (perforations, notches). | Perforated dividers and stub notches allowed; no decorative gradients. |
| Rule 13 | At most one unprompted animation per page; reduced motion honored; drop confetti under reduced motion. | Operate pages get no unprompted motion. Presentation keeps its keyboard-triggered rank reveals. |
| web-design section 2 | Operate dials 1 / 1 / 7-8 with `neutral-*` monochrome; Read lists `/notifications` as monochrome "until it is moved onto the public theme"; Stage is light monochrome. | Keep the Operate and Stage dials (density, motion, layout) and change only their palette line. Move `/notifications` onto the public theme. Stage stays light (paper), high contrast. |
| web-design section 5 | Fonts in `src/app/public-fonts.ts`; motifs must come from the printed card. | Reuse `public-fonts.ts` as is (no rename). Staff motifs: booth stickers, stub headers, perforation hairlines, wordmark. No hero art, halftone or parallax on staff pages. |
| anti-slop section 3 | Visual tells pass (eyebrows, middle-dot meta strings, arrow on every link, identical rounded cards, fade-in on every section). | Apply the same pass to the staff pages. The current staff UI has several of these (uppercase tracked labels above headings, "N modules available" drawer subtitle) and they get removed. |
| anti-slop section 4 | Harden at 360px, then 1280x720, 1440x790, 1920x1080 or wider. | Added to verification. |

## Design direction

The staff side is the back office of the print shop. Paper background, ink text, a field-green masthead (or sidebar on admin desktop), marigold only for the single primary action per view and for booth stickers. Booth codes render as the existing sticker style, scaled down to 32-40px, wherever a code appears (leaderboard, booth table, audit rows, scanner tally, presentation winners). Serials, PINs, batch numbers and tallies use IBM Plex Mono with tabular numerals. Section dividers are hairlines or perforation masks, never boxed card stacks.

Operate dials stay as they are: variance 1, motion 1, density 7-8. No scroll stories, parallax, or card tilt on staff pages.

Measured contrast for the token pairs used: ink on paper 14.1:1, muted on paper 7.2:1, ink on spot 7.7:1, card on field 8.2:1, on-field on field 6.5:1.

## Approach

### Step 0. Record the owner's decision in the rules (documents only)

- `ui-ux.md` Rule 2: change the monochrome bullet so it covers nothing (or only future surfaces), and widen the exception heading to "public pages, staff portals, notifications and presentation (2026-12-10)" with the same token, fill and status clauses. Add the staff-specific allowed fills: field masthead and sidebar with on-field text, the active navigation marker.
- `web-design` SKILL.md: Operate and Stage palette cells point to the print system; Read row drops the `/notifications` monochrome note; section 5 notes that staff pages use the tokens but not the hero motifs.
- `mobile-web-ui` SKILL.md section 2: update the shell example classes to the token form.

These three files carry uncommitted owner edits. Default: I edit on top of them and commit nothing in those files until you say how to commit them (see open decisions).

### Step 1. One theme layer, still in one file

Problem: about 1,400 `neutral-*` Tailwind classes across the staff components.

Fix, keeping every color in `src/components/public/public-theme.module.css`:

- Inside `.theme`, map Tailwind's neutral ramp to the tokens. Tailwind v4 utilities read `var(--color-neutral-*)`, so this re-tints every existing neutral class under any element with `.theme`:
  - 50 paper, 100 mint, 300 hair, 600 muted, 900 and 950 ink.
  - In-between steps derived with `color-mix()` from tokens, no new hex: 200 = hair/mint, 400 = hair/muted (borders and disabled only, Rule 7 bans it for text), 500 = 90% muted on paper (about 5.6:1), 700 and 800 = muted/ink.
- Side effect, intended: the few neutral classes already on public pages (`venue-floor-map.tsx`, `projects-mobile-nav.tsx`) pick up the ink tint too.
- Staff page roots get `${publicFontVariables} ${theme.theme}` the same way the public pages do. `.theme` sets `flex: 1`, paper background, Plex Sans body.
- Fills in staff components use token references only (`bg-(--spot)`, `bg-(--field)`, `text-(--on-field)`). The standards checker matches only `bg-{hue}-{n}`, so these pass it, and they also satisfy the written rule.
- Root `layout.tsx` and the Sonner toaster stay unchanged: the toaster renders outside the page scope and already uses an outline style, which matches the "ink outline, not a fill" clause.

Result after Step 1 alone: every staff page is on-palette and on-brand type with no layout change. Each later step can ship on its own.

### Step 2. Shared staff shell

Four page headers are copy-pasted (`exhibitor`, `production`, `registration`, `notifications`) and the admin header is a fifth variant.

- New `src/components/staff/staff-masthead.tsx` (server component): field band with `Wordmark` (year hidden below 400px), the portal name in Anybody, `NotificationBell`, Logout. Safe-area top padding comes from the root layout already (mobile-web-ui section 1), so no double padding. Back-to-home link stays.
- Exhibitor tabs: the stub-shaped tab bar language from `projects.module.css`, as a small CSS module next to the masthead.
- `admin-workspace.tsx`: keep the behavior (collapsible sidebar, drawer for 4+ sections, saved preference, Escape and scroll lock). Restyle only: sidebar on `--field-deep` with on-field labels and the wordmark; active item becomes a paper tab with a spot marker instead of a black bar; header on paper with the section title in Anybody; drawer matches the sidebar; drop the redundant "N modules available" subtitle (Rule 5).
- Buttons: one spot-filled primary per view (ink text), secondary outlined in ink, destructive outlined, never spot.

### Step 3. Per-role surfaces

- **Login**: split layout from 1024px (field panel with wordmark and event facts from `src/lib/event/details.ts`, form on paper); on phones the field band becomes a short masthead above the form. Sign in is the spot action. Dev presets become outlined chips. Loading, error and wrong-role states stay.
- **Admin, Overview**: `LiveLeaderboard` rows get booth stickers, award titles as stub headers (reuse the perforation styling from `award-stubs.module.css`), tabular counts. `KeepWarmCard` becomes a compact status strip with a word for its state.
- **Admin, Cards / Booths / Programs / Exports / Audit**: inherit the theme; booth codes become stickers; serials and receipt IDs in Plex Mono with `select-text`; hairline rows; remove card-in-card nesting and eyebrow labels where found.
- **Production**: batch generator holds the one spot action; PDF explorer rows show the batch number in mono; preview modal on paper with `h-dvh`.
- **Registration**: layout kept; bind confirmation is the spot action in the bottom 40%; counters in mono.
- **Exhibitor**: field masthead with the booth sticker, tally in large tabular mono, scanner controls in the thumb zone. Scan result region: word plus icon plus outline (field outline for accepted, heavy ink outline for rejected), `aria-live` as now, feedback still through `src/lib/scanner/feedback.ts` (Rule 8).
- **Notifications**: moved onto the Read print system: paper, Anybody headings, 65-75ch measure, version list as stub tabs.
- **Presentation**: paper stage, award title on a stub, winner stickers, rank numerals in Anybody; keyboard controls and reduced-motion behavior unchanged.
- **Shared UI**: `SimpleSelect` and `SearchableProgramPicker` restyled to the visual of `filter-select.module.css`; their 16px triggers stay (Rule 12). `QrScanner` frame on ink.

## Open decisions (defaults chosen; say if you want otherwise)

1. **Rule file commits.** Default: I add the Step 0 text on top of your uncommitted edits and leave those three files unstaged, so you commit them with your own changes. Alternative: commit your edits and mine together in one docs commit on this branch.
2. **Presentation.** Default: light paper stage, as web-design Stage asks. Alternative: a field-green stage for the projector, which needs a Stage rule change.

## Delivery order

One branch, one commit per step (Step 0 per decision 1), so Step 1 can be reviewed or reverted alone. Your other uncommitted changes (scripts, `.gitignore`, `AGENTS.md`, `repository_map.md`) stay untouched and unstaged.

## Verification

- Design Read line (web-design section 1) written per page before restyling it.
- `npx tsc --noEmit`, `npm run lint -- --max-warnings=0`, `npm run build`.
- `npm run test:e2e:browser` (emoji, 360px overflow, 16px inputs, background-fill audit, touch targets).
- Browser pane pass with the dev account presets at 360px, then 1280x720, 1440x790 and 1920x1080: login, admin (six sections, drawer, collapsed sidebar), production, registration, exhibitor (both tabs), notifications, presentation. Check loading, empty, error and offline states where present; 80+ character titles; `0` and `9,999` tallies; keyboard focus; reduced motion.
- Computed-color check of the `color-mix()` steps against Rule 7 (500 at 4.5:1 or better on paper and white).
- Anti-slop: code, microcopy, visual tells and the 4-pass gate, with findings reported by P0-P3.
- No ticket lifecycle, crypto, or Realtime logic changes, so `test:crypto`, `test:e2e:flow` and `test:ws` are not required; run `test:e2e:flow` once if scanner or registration form markup changes.
