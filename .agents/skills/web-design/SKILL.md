---
name: web-design
description: >-
  Defines component standards, Surface Modes (Operate/Read/Stage), locked visual calibration dials,
  high-contrast monochrome styling, responsive layouts, and tactile UI patterns in Next.js with
  Tailwind CSS, CSS Modules, and custom UI primitives. Use when building UI layouts, styling
  components, designing mobile-to-desktop viewports, or formatting typography. Do not use for
  Route Handlers, database mutations, or cryptographic operations.
---

# Web Design & Interface Craftsmanship Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Policy Precedence

All interfaces must satisfy [.agents/rules/ui-ux.md](../../rules/ui-ux.md) (Rules 1–14: zero emojis, zero chromatic background fills on text/icons, no decorative gradients, no redundant eyebrows or repeated copy, `>= 44x44px` touch targets, venue contrast, mobile-first unprefixed Tailwind, `dvh`, safe areas, `>= 16px` inputs, motion restraint, and state completeness).

**Precedence rule:** `.agents/rules/ui-ux.md` Rules 1–14 strictly override any general or external aesthetic heuristic. Never import chromatic palettes, tinted badges, asymmetric layout chaos, or gratuitous motion into Itechtivity 2027.

---

## 2. Pre-Implementation Design Read

Before creating or refactoring any page or multi-element component, state a one-line Design Read to lock scope and prevent desktop-first or marketing-template drift:

```text
Surface: [Operate | Read | Stage] | Viewport: 360px -> desktop | Primary action: [single core task] | Failure states: [loading, empty, offline/error]
```

---

## 3. Surface Modes & Locked Calibration Dials

Itechtivity 2027 contains three distinct surface types. Keep layout variance, motion intensity, and visual density locked to the surface preset below (1–10 scale) rather than improvising ad-hoc styling:

| Surface Mode | Routes | Locked Dials (Variance / Motion / Density) | Styling System & Visual Discipline |
|---|---|---|---|
| **Operate** | `/exhibitor`, `/registration`, `/production`, `/admin`, `/login` | Variance `1` · Motion `1` · Density `7–8` | Tailwind `neutral-*` monochrome. Earned familiarity over novelty: strict single-column mobile grids, 1px hairline dividers (`divide-y divide-neutral-200`, `border-t`) instead of boxed card stacks, zero decorative shadows, instant tactile tap feedback only. |
| **Read** | `/`, `/projects`, `/validate`, `/notifications` | Variance `2–3` · Motion `2` · Density `5` | Preserves existing CSS Modules (`src/app/page.module.css` using `--ink`/`--muted`/`--line` custom properties, plus `src/app/projects/projects.module.css` and `src/components/public/booth-directory.module.css` using the matching monochrome palette `#171717`/`#525252`/`#d4d4d4`), hairline borders, 65–75ch reading measure on desktop, and `prefers-reduced-motion: no-preference` entrance restraint. |
| **Stage** | `/presentation` | Variance `2–3` · Motion `2–3` · Density `3` | High-contrast light monochrome (`bg-white`) calibrated for auditorium projectors, keyboard controls (`ArrowLeft`, `ArrowRight`, `F`), and restrained rank-reveal choreography honoring `prefers-reduced-motion`. |

### Monochrome Token & Dark-Mode Convention (`src/app/globals.css`)
* Active portals render on light monochrome surfaces (`bg-white`, `bg-neutral-50`, `text-neutral-900`, `border-neutral-200`/`300`).
* `src/app/globals.css` defines semantic variables (`--background`, `--foreground`, `--border`, `--input`, `--ring`) and reserved `.dark` overrides that are currently unused in `src/`. Do not introduce partial `dark:` classes on isolated components without an explicit product-wide dark-mode mandate.

---

## 4. Layout, Hairlines, Typography & Primitive Reuse

### 4.1 Mobile-First Progressive Grids & Structural Hairlines
* Write unprefixed Tailwind utilities for `360px–430px` viewports first; use `sm:`, `md:`, and `lg:` strictly for progressive expansion (`grid-cols-1 lg:grid-cols-2`).
* Use `min-h-dvh` or `h-dvh` instead of `h-screen` / `100vh`, and verify zero horizontal overflow (`auditHorizontalOverflow` in `src/lib/test/standards-checker.ts`).
* **Anti-Card-in-Card Discipline:** In dense Operate views (vote logs, audit trails, registration history, batch queues), separate rows with crisp 1px hairlines (`divide-y divide-neutral-200` or `border-b border-neutral-200`) rather than nesting rounded bordered cards inside bordered cards or adding `shadow-md`/`shadow-lg`.
* **Shared Primitives (`src/components/ui/`):** Reuse `SimpleSelect`, `SearchableProgramPicker`, and `QrScanner` rather than building duplicate dropdowns or camera scanners.

### 4.2 Fixed `rem` Type Scale, Tabular Metrics & Contrast
* Use a tight, deliberate `rem` scale for Operate interfaces rather than erratic fluid `clamp()` jumps:
  - Page heading: `text-lg` / `text-xl font-semibold tracking-tight text-neutral-900`
  - Section heading: `text-sm font-semibold uppercase tracking-wider text-neutral-900` (only when functionally demarcating a section; never as a redundant eyebrow per Rule 4)
  - Body copy: `text-sm text-neutral-800` (minimum `14px`)
  - Secondary metadata: `text-xs text-neutral-600` (never `text-neutral-400` on white)
  - Form controls (`<input>`, `<select>`, `<textarea>`): `text-base` (`>= 16px` on mobile per Rule 12, `placeholder:text-neutral-500`)
* **Mandatory Monospace Tabular Numerals:** Apply `font-mono tabular-nums` to all vote tallies, card/stub serials (`B27-B01-0001-S1`), manual PINs, batch numbers, counters, and timestamps so live Realtime updates never cause horizontal layout jitter.

```tsx
// GOOD: Monochrome high-density Operate row with 1px hairline and tabular-nums
<li className="flex min-h-11 items-center justify-between gap-3 border-b border-neutral-200 py-2.5">
  <div className="min-w-0">
    <p className="truncate text-sm font-medium text-neutral-900">{booth.projectTitle}</p>
    <p className="font-mono text-xs text-neutral-600 select-text">{booth.code}</p>
  </div>
  <span className="shrink-0 font-mono text-base font-semibold tabular-nums text-neutral-900">
    {booth.voteCount}
  </span>
</li>
```

---

## 5. Tactile Touch & Motion Discipline
* Enforce `min-h-11 min-w-11` (`44x44px`) on all interactive controls, generous hit padding (`px-4 py-3`), and crisp monochrome active states (`active:scale-[0.98] transition-transform` or `active:bg-neutral-800`).
* Preserve visible keyboard focus rings (`:focus-visible` outline in `src/app/globals.css`).
* Gate any entrance or reveal transition on `prefers-reduced-motion: no-preference` (or Tailwind `motion-safe:`), and never delay scanner or registration interactions with animations.

For state completeness, microcopy clarity, and the 4-pass UI hardening gate (`audit`, `distill`, `clarify`, `harden`), run [.agents/skills/anti-slop/SKILL.md](../anti-slop/SKILL.md).
