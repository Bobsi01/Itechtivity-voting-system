# Public landing and projects redesign

Date: 2026-12-09. Branch: `feat/landing-ui-redesign`. Status: direction approved in conversation; the owner asked to build directly after the mockup rounds, so this doc records the decisions instead of gating them.

## Why

The public pages (`/` and `/projects`) read as a grey wireframe. The owner wants them to feel like Itechtivity, the yearly UCC Computer Studies thesis exhibit, and like a voting event, without looking generated.

Visitors arrive two ways: from the department Facebook page before the event, and from QR codes at the venue. The landing page serves the first group (what the event is and how to take part), with a clear button into the projects for the second.

## Goals

- Landing page, in this order (approved): hero with event identity, date and venue; what Itechtivity is; what happens there (booths, research conference, awards); how to take part; the six awards; a closing call to explore the projects; footer.
- Projects directory and its tabs (projects, floor map, awards, voting guide) restyled in the same language, with less chrome above the search box on phones.
- Design at 360-430px first, then 1080p desktop.

## Non-goals

- No staff login links and no vote standings on public pages (standings are admin-only).
- No changes to APIs, database schema, the staff or booth portals, or the shared `VenueFloorMap` internals (admin and exhibitor views use it too).
- No dark mode.

## Anti-goals

- Generic AI page patterns: identical rounded cards, gradient washes, eyebrow labels, decorative motion everywhere, flat literal shape doodles.

## Constraints

- The 2027 poster does not exist yet and Itechtivity changes its palette every year. All colors live in a few CSS custom properties on the public pages so they can be re-skinned in one place.
- `ui-ux.md` Rule 2 says the app is light monochrome. The owner explicitly asked for color on the public pages, which Rule 2 permits ("unless the user explicitly asks"). Staff and booth portals stay monochrome. The rule files have uncommitted owner edits, so this change does not edit them; the owner should record the public-page exception there.
- Contrast (Rule 7), 44px targets (Rule 6), 16px inputs (Rule 12), `dvh` (Rule 10), reduced motion (Rule 13), and the full state set (Rule 14) still apply.
- CSP allows only self-hosted fonts: use `next/font/google` (downloaded at build, served from the app).

## Approaches considered

1. Ballot stub: award stubs as the centerpiece. Strong voting feel, weak event identity.
2. Exhibit poster: poster-style hero, quiet list directory. Strong event identity, generic below the fold.
3. Card as the map: the bingo grid as a tappable index. Strong at the venue, wrong for Facebook visitors.

Picked: the poster-first page structure of (2) with the card and stub language of (1) carrying the visuals. A third round of flat HTML mockups was rejected as too obviously generated, so the build uses real libraries and print vernacular instead of literal shape grids.

## Design

### Concept: the printed card

The event's real object is a printed A4 bingo card. The visual language comes from print production: a second spot ink (marigold) on paper, crop marks, die-cut stickers with booth codes, perforated stubs. The card illustration is generated from the same geometry as the PDF (`getBoothCode` from `src/lib/pdf/booth-grid.ts`), so codes and the CSD block are where they are on paper.

### Tokens (placeholder until the 2027 poster)

| Name | Value | Use |
|---|---|---|
| `--paper` | `#f5f6f1` | page |
| `--ink` | `#0f2a1d` | text, rules |
| `--field` | `#1f5a36` | hero field, accents |
| `--spot` | `#f2a93b` | stickers, i-dot, primary action fill (ink text on it) |
| `--muted` | `#46564c` | secondary text (7:1 on paper) |
| `--hair` | `#c9d2cb` | hairlines |

Type: Anybody (variable width and weight) for display, IBM Plex Sans for body, IBM Plex Mono for booth codes and serials (they are printed in a monospace on the card).

### Motion (library: `motion`)

- Hero: the card illustration enters once and tilts toward the pointer on desktop.
- How to take part: a sticky sequence; the card stays in view while three steps scroll past; step 2 stamps stickers on, step 3 tears stub off. This is the one memorable moment.
- Award stubs tilt slightly when tapped.
- `prefers-reduced-motion` renders all states statically.

### Content sources

- Awards: active rows of the `awards` table (same query as `/projects`).
- Booth count: `booths` table count.
- Event edition, date and venue: a typed constant in `src/lib/event/details.ts`, marked as placeholders until the 2027 details are set.
- Voting steps: one shared module used by the landing page and the voting guide tab, so the two never drift.

## Left to the builder

Exact spacing, the desktop grid, and microcopy within the approved section list.
