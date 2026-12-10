---
name: web-design
description: >-
  Visual system procedures for this repository: the pre-implementation Design Read, Surface
  Modes (Operate, Read, Stage) with locked calibration dials, the monochrome type scale, tabular
  numerals, hairline layouts, shared UI primitives, and the public print system for /, /projects
  and /validate. Use when building or restyling pages,
  layouts, or components, or choosing typography. Do not use for Route Handlers, database
  mutations, or cryptographic operations.
---

# Web Design Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

Every interface must satisfy [ui-ux Rules 1-14](../../rules/ui-ux.md), which override any external aesthetic heuristic. This skill chooses *how* to style within those rules. Handheld patterns are in [mobile-web-ui](../mobile-web-ui/SKILL.md); the completion gate is in [anti-slop](../anti-slop/SKILL.md).

## 1. Design Read (state it before building)

Before creating or refactoring a page or multi-element component, write one line:

```text
Surface: [Operate | Read | Stage] | Viewport: 360px -> desktop | Primary action: [single core task] | Failure states: [loading, empty, offline/error]
```

## 2. Surface Modes and locked dials

Dials are on a 1-10 scale. Stay within the preset instead of improvising.

| Surface | Routes | Variance / Motion / Density | Visual discipline |
|---|---|---|---|
| **Operate** | `/exhibitor`, `/registration`, `/production`, `/admin`, `/login` | 1 / 1 / 7-8 | Print palette through the `.theme` neutral ramp (section 5), staff motifs only (wordmark, booth stickers, stub headers, perforation hairlines; no hero art or parallax); one spot primary action per view; single-column mobile grids; hairline row dividers instead of boxed card stacks; no decorative shadows; instant tap feedback only. |
| **Read** | `/`, `/projects`, `/validate`, `/notifications` | 4-5 / 3 / 5 | Public print system in section 5: the yearly event palette from `src/components/public/public-theme.module.css` (owner-approved Rule 2 exception), Anybody and IBM Plex type, print-shop motifs; 65-75ch reading measure; motion follows Rule 13. |
| **Stage** | `/presentation` | 2-3 / 2-3 / 3 | Light high-contrast print palette on paper for projectors (booth stickers, award stubs, Anybody rank numerals); keyboard controls (`ArrowLeft`, `ArrowRight`, `F`); restrained rank reveals that respect reduced motion. |

## 3. Type scale (Operate)

Staff pages render inside `.theme`, so `neutral-*` classes resolve to the print palette and `font-mono` resolves to IBM Plex Mono. Page and section titles may use Anybody (`font-(family-name:--font-display)`); body text stays IBM Plex Sans.

| Role | Classes |
|---|---|
| Page heading | `text-lg` or `text-xl font-semibold tracking-tight text-neutral-900` |
| Section heading | `text-sm font-semibold uppercase tracking-wider text-neutral-900` (only as a real section heading, Rule 4) |
| Body | `text-sm text-neutral-800` |
| Secondary metadata | `text-xs text-neutral-600` |
| Form controls | `text-base` with `placeholder:text-neutral-500` (Rule 12) |

Use a fixed `rem` scale; avoid fluid `clamp()` jumps in Operate views.

**Tabular numerals:** apply `font-mono tabular-nums` to tallies, serials, PINs, batch numbers, counters, and timestamps so live updates never shift layout.

## 4. Layout patterns

- Dense lists (vote logs, audit trails, registration history, batch queues) separate rows with `divide-y divide-neutral-200` or `border-b border-neutral-200`.
- Reuse the shared primitives in `src/components/ui/` (`SimpleSelect`, `SearchableProgramPicker`, `QrScanner`) instead of building new dropdowns or scanners. On public pages, use the public components in section 5.
- Interactive states: `active:scale-[0.98] transition-transform` or `active:bg-neutral-800`; keep the global `:focus-visible` outline from `src/app/globals.css`.

```tsx
// Operate row: hairline, truncation, copyable code, tabular tally
<li className="flex min-h-11 items-center justify-between gap-3 border-b border-neutral-200 py-2.5">
  <div className="min-w-0">
    <p className="truncate text-sm font-medium text-neutral-900">{booth.projectTitle}</p>
    <p className="select-text font-mono text-xs text-neutral-600">{booth.code}</p>
  </div>
  <span className="shrink-0 font-mono text-base font-semibold tabular-nums text-neutral-900">
    {booth.voteCount}
  </span>
</li>
```

## 5. Read surface: the public print system

The public pages are built around the physical bingo card: the site should feel like the printed card, the poster and the booth hall, not like a SaaS landing page. Itechtivity redesigns its poster every year, so palette and motifs are swappable and the structure is not.

**Tokens.** All colors live in `src/components/public/public-theme.module.css` (`--paper`, `--card`, `--ink`, `--field`, `--field-deep`, `--spot`, `--muted`, `--hair`, `--mint`, `--on-field`). Components reference tokens only. A new year's poster is a token edit.

**Type.** Loaded with `next/font/google` in `src/app/public-fonts.ts` (the CSP allows only self-hosted fonts):

| Role | Face |
|---|---|
| Display headings, slot numbers, wordmark | Anybody, 800-900 weight, `font-stretch` 62-125% for condensed or wide moments |
| Body, buttons, forms | IBM Plex Sans 400-700 |
| Booth codes, serials, counters | IBM Plex Mono 500-600, `tabular-nums` |

Buttons use the body face; Anybody lowercase reads oddly at button sizes.

**Motifs, each tied to the real card.** Every decorative device must come from the printed card or the press that prints it:
- Booth stickers: spot circles with a mono `CS-nn` code and a white die-cut ring.
- Award stubs: notched ends, a dashed tear edge, a big slot number and a QR mark.
- Tickets: notched sides for date, venue and card status.
- Perforated edges between bands: a `radial-gradient` shape mask.
- Press marks in the hero: crop marks, registration targets and a halftone field.
- The card illustration (`bingo-card-art.tsx`) is drawn from `getBoothCode` in `src/lib/pdf/booth-grid.ts`, so it matches the printed layout.

**Hierarchy.** Lead with the event, not the software: the hero sells Itechtivity (title, edition, when and where), then what happens there, then how to take part, then the awards, and only then the project directory. The directory sits one tap away, as a button and as a header link.

**Shared public components** (reuse before building new ones):

| Component | Use |
|---|---|
| `wordmark.tsx` | Dotted-i wordmark |
| `hero-backdrop.tsx` | Halftone, press marks, loose stickers and a stray stub, with spring-smoothed parallax |
| `hero-card.tsx`, `bingo-card-art.tsx` | Animated card with sticker, activation and torn-stub states |
| `voting-story.tsx`, `voting-steps.ts` | Sticky card, step rail and scroll-settled steps; one step list shared by `/` and the guide tab |
| `prize-wheel.tsx` | Tappable practice wheel, with a win (confetti) or try-again result |
| `award-stubs.tsx` | Award stubs, with six "to be announced" placeholders when awards cannot load |
| `filter-select.tsx` | Listbox filter: a bottom sheet on phones, a popover from 640px |
| `public-menu.tsx` | Three-dot overflow menu for page links |

**Scale for real screens.** Check every layout at 360-430px, then at 1280x720, 1440x790 (a 2.8K laptop at 200% scaling, after browser chrome), 1920x1080 and 2560x1440. From 1024px the hero fills the first screen with type and art capped by `svh`. From 1680px the column widens to about 1640px and supporting text steps up, so large monitors do not get a narrow strip.

**Background layers stay quiet.** Decoration sits behind content (`isolation: isolate`, content at `z-index: 1`), never overlaps text or buttons, and uses low opacity and soft shadows. If an element competes with the headline, shrink it, fade it or delete it.

## 6. Finish

Run the [anti-slop](../anti-slop/SKILL.md) 4-pass gate before marking the change done.
