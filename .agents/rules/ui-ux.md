---
trigger: glob
globs: "src/app/**/*.tsx, src/components/**, **/*.css, tailwind.config.ts"
description: "UI and UX Rules 1-14 for pages, layouts, components, and styles."
---

# UI and UX Rules

This file is the single authoritative UI policy for every Itechtivity 2027 interface. Rules 1-14 override any general or external aesthetic heuristic. Skills reference these rules by number instead of restating them: [web-design](../skills/web-design/SKILL.md) (visual system), [mobile-web-ui](../skills/mobile-web-ui/SKILL.md) (handheld patterns), and [anti-slop](../skills/anti-slop/SKILL.md) (the 4-pass gate run before a UI change is done).

Rules marked **[checked]** are audited automatically by `src/lib/test/standards-checker.ts` through `npm run test:e2e:browser`. The checker covers common cases only; the written rule is the requirement.

## 1. Styling invariants

### Rule 1: NEVER Use Emoji in the UI

**[checked]** No emojis or Unicode pictographs in any interface text, alert, button, badge, heading, or toast; the same ban covers agent responses, code, comments, and commit messages. Use monochrome `lucide-react` icons or plain text.

### Rule 2: NEVER Use Background Colors on Text or Icons

**[checked, partial]** Never place text, badges, status pills, or icons on a chromatic fill (any hue at any shade `-50` to `-950`, opacity variants such as `bg-primary/10`, or arbitrary hex values) unless the user explicitly asks for it.

- Permitted: neutral surfaces (`bg-white`, `bg-neutral-50`, the semantic tokens in `src/app/globals.css`), monochrome borders, font weight, and the monochrome primary button (`bg-neutral-900 text-white`).
- Icons are bare stroke glyphs (`text-neutral-900`, `text-neutral-500`) with no colored patch behind them.
- Every page is light. The `.dark` tokens in `globals.css` are reserved; do not add `dark:` classes to individual components without a product-wide dark-mode decision.
- **Owner-approved exception, print palette (public pages 2026-12-09; staff portals, `/notifications` and `/presentation` 2026-12-10).** `/`, `/projects`, `/validate`, `/login`, `/admin`, `/production`, `/registration`, `/exhibitor`, `/notifications` and `/presentation` use the yearly event print palette defined only in `src/components/public/public-theme.module.css` (`--paper`, `--card`, `--ink`, `--field`, `--field-deep`, `--spot`, `--muted`, `--hair`, `--mint`, `--on-field`). The same file maps Tailwind's `neutral-*` ramp onto these tokens inside `.theme`, so neutral classes in those pages render in the palette. Within those pages:
  - Fills may only come from these tokens, never raw hex or Tailwind hues in components. Use token classes such as `bg-(--spot)` and `text-(--on-field)`. Re-skin for a new year's poster by editing the tokens in that one file.
  - Allowed fills behind text: the spot primary action (one per view), booth stickers, the current-step or current-navigation marker, card and stub status chips, and field or ink bands with `--card` or `--on-field` text (public mastheads, staff mastheads and the admin sidebar). Every text-on-fill pair meets Rule 7 contrast (ink on spot, card on field).
  - A status is never carried by color alone: it is always a word ("Used", "Unused", "Activated"). Transient messages, such as a result caption, use an ink outline, not a fill.
  - Icons stay bare stroke glyphs, except the round spot token behind an icon in the public overflow menu.

### Rule 3: Avoid Gradients Unless Semantically Meaningful

No decorative gradients on backgrounds, cards, text, or borders. `radial-gradient` used purely as a shape mask (perforated edges, ticket and stub notches on public pages) is not a color gradient and is allowed.

### Rule 4: Avoid Redundant Eyebrow Labels

Do not place small uppercase tracked labels above headings when the context is already established. An uppercase section heading is allowed only when it is the heading that demarcates a section.

### Rule 5: Avoid UI Redundancy

Do not repeat titles, subtitles, or metadata already conveyed by the primary heading or surrounding context. No card-in-card nesting and no heavy decorative shadows (`shadow-md` and above on utility surfaces); separate rows with 1px hairlines instead.

## 2. Booth ergonomics

### Rule 6: Minimum Touch Target Size

**[checked, warning only]** Every clickable element, scanner control, manual entry key, and form input is at least 44x44px (`min-h-11 min-w-11`).

### Rule 7: High-Contrast Venue Visibility

Critical statuses, award titles, and scan alerts target at least 7:1 contrast (`text-neutral-600` or darker on white). Placeholders and secondary metadata meet at least 4.5:1 (`text-neutral-500` minimum). Never use `text-neutral-400` or lighter on white.

### Rule 8: Multi-Sensory Feedback

Every scan outcome triggers three signals together through `src/lib/scanner/feedback.ts`: a visual status (border, text, and an `aria-live` announcement), an audio cue, and a haptic pulse. Components never reimplement audio or vibration code.

## 3. Mobile-first architecture

Design and build every interface for handheld use first, then enhance for tablet and desktop.

### Rule 9: Unprefixed Mobile-First Styling

**[checked: horizontal overflow]** Unprefixed Tailwind classes target 360-430px viewports. `sm:`, `md:`, and `lg:` are progressive enhancements only, never the base style. No horizontal overflow at 360px.

### Rule 10: Dynamic Viewport Height (`dvh`)

Never use `h-screen` or `100vh` for full-screen layouts, scanner shells, drawers, or modals. Use `h-dvh` or `min-h-dvh`. A first-screen hero may use `min-height: 100svh` so it does not jump as the mobile toolbar hides; size its type and art with `svh` as well as `vw` so primary actions stay above the fold on short laptop windows.

### Rule 11: Hardware Safe-Area Insets

Headers pad with `env(safe-area-inset-top)`; sticky footers and bottom bars pad with `max(0.75rem, env(safe-area-inset-bottom))`. The root `viewport` export keeps `viewportFit: 'cover'`.

### Rule 12: iOS Auto-Zoom Prevention

**[checked]** Every `<input>`, `<select>`, and `<textarea>` renders at 16px or larger on mobile (`text-base`). Custom listbox triggers that replace a `<select>` follow the same 16px minimum. The root layout currently disables pinch zoom; do not restrict zoom further (see [OI-6](../README.md#open-issues)).

### Rule 13: Touch Ergonomics, Motion Restraint & Thumb Zone

- Keep `touch-manipulation` on custom interactive elements. The root `<body>` is `select-none`, so add `select-text` to every serial, PIN, receipt ID, and copyable value.
- Primary actions (camera controls, bind confirmation, manual entry) sit in the bottom 40% of the viewport.
- Honor `prefers-reduced-motion` for every transition, including caption swaps, scroll-linked parallax, smooth-scroll settles, and celebratory effects (drop confetti entirely); never block a task behind decorative motion.
- Allow at most one unprompted animation per page; all other motion answers a user action or scroll position.
- Scroll-driven UI derives its state from element positions on each scroll (passive listeners, one `requestAnimationFrame` per frame), never from viewport enter events alone, which misfire when scrolling back up under sticky elements. Anything sticky publishes its height (for example `--sticky-offset`) so scroll targets and `scroll-margin-top` clear it.
- Never use `scroll-snap-type: mandatory` on the document; it traps the rest of the page. To snap a section, settle to the nearest item on `scrollend` (with a short idle fallback of about 70ms, and wait for `touchend`), and do nothing outside that section.

### Rule 14: State Completeness & Venue Resilience

Every interactive workflow renders `loading` (layout-stable), `empty`, `error` (with a volunteer-friendly recovery action), `offline` or degraded network (retry-safe), `disabled`, `focus-visible`, and `success` states, with no layout collapse or clipped text at 360px. Copy is direct and operational: say what happened and what to do next.
