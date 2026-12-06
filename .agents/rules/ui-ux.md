# UI & UX Governance Rules

These rules are the single authoritative policy for all Itechtivity 2027 interfaces. Skills (`web-design`, `mobile-web-ui`, `anti-slop`) define procedures and examples; **Rules 1-14 below strictly override any external or general aesthetic heuristic.**

## 1. Absolute Styling Invariants (Strict User Directives)

### Rule 1: NEVER Use Emoji in the UI
* **Scope:** This prohibition also applies to agent responses, code, and comments.
* **Strict Prohibition:** Emojis (such as rocket, checkmark, cross mark, party popper, mobile phone, lock, or any Unicode pictograph) are strictly forbidden across all user interfaces, alerts, buttons, badges, headings, and toast messages.
* **Alternative:** Use clean, professional monochrome vector icons from `lucide-react` (e.g., `<Check />`, `<AlertCircle />`, `<Camera />`, `<Lock />`) or concise, high-contrast typography.

### Rule 2: NEVER Use Background Colors on Text or Icons
* **Strict Prohibition:** Never wrap text, badges, status pills, or icons in chromatic background color fills, highlights, badge bubbles, or pill backgrounds unless explicitly instructed by the user. This applies to all chromatic shades (`-50` through `-950`, opacity variants like `bg-primary/10`, and arbitrary hex colors), regardless of current automated regex coverage in `src/lib/test/standards-checker.ts`.
* **Forbidden Examples:**
  - `bg-blue-100 text-blue-700` pill badges behind text.
  - `bg-primary/10 p-2 rounded-full` colored circle containers behind icons.
  - `bg-yellow-50 text-yellow-800` warning highlight bars behind text.
* **Permitted Standards:**
  - Render text directly on neutral light-default surfaces (`bg-white`, `bg-neutral-50`, or semantic tokens from `src/app/globals.css`) using clear typography, font weights, and crisp monochrome borders (`border border-neutral-300`). Note: `src/app/globals.css` defines reserved `.dark` tokens, but the active application uses light monochrome across all portals including `/presentation`.
  - High-contrast monochrome primary action buttons (`bg-neutral-900 text-white` or `hover:bg-neutral-900 hover:text-white` with `border border-neutral-900`) are permitted.
  - Render icons as clean SVG glyphs using pure stroke colors (`text-neutral-900`, `text-neutral-500`, `stroke-current`) without colored background patches.

### Rule 3: Avoid Gradients Unless Semantically Meaningful
* Do not apply decorative gradients to backgrounds, cards, text, or borders unless the gradient carries a clear functional or semantic purpose.

### Rule 4: Avoid Redundant Eyebrow Labels
* Do not place small uppercase tracked-out "eyebrow" labels above headings (e.g., `COMPUTER STUDIES DEPARTMENT • UNIVERSITY OF CALOOCAN CITY` above `ITECHTIVITY 2027`) when that context is already established or redundant.

### Rule 5: Avoid UI Redundancy
* Keep the interface concise and avoid repeating titles, subtitles, or metadata that are already communicated by the primary heading or surrounding context. Avoid card-in-card nesting and heavy decorative drop shadows.

---

## 2. Tactile Booth & Mobile Ergonomics

### Rule 6: Minimum Touch Target Size
* All clickable elements, scanner action buttons, manual entry keys, and form inputs must have a minimum touch target of **44x44px** (`min-h-11 min-w-11` / `min-h-[44px] min-w-[44px]`) to ensure error-free operation on handheld mobile devices.

### Rule 7: High-Contrast Venue Visibility
* Exhibition halls often have dim ambient lighting or harsh overhead glare.
* Never use faint gray-on-gray text (e.g., `text-neutral-400` on white). Enforce high contrast (`> 7:1` AAA target using `text-neutral-900`, `text-neutral-800`, `text-neutral-700`, `text-neutral-600`) for critical statuses, award titles, and scan alerts, and at least WCAG AA (`>= 4.5:1`, e.g., `placeholder:text-neutral-500`) for placeholders and secondary metadata.

### Rule 8: Multi-Sensory Feedback
* Every ticket scan outcome must trigger three simultaneous signals (via `src/lib/scanner/feedback.ts`):
  1. **Visual:** Clean high-contrast border, status text, and accessible live-region announcement (`aria-live`).
  2. **Acoustic:** Immediate synthesized audio beep via HTML5 Web Audio API (`playAudioFeedback`).
  3. **Haptic:** Hardware vibration pulse (`triggerHapticFeedback`, single 80ms pulse on success, triple pulse on rejection) on mobile devices.

---

## 3. Mandatory Mobile-First Web App Architecture

All user interfaces must be conceptualized, styled, and coded as **Mobile-First Web Applications** before consideration for tablet or desktop viewports. See [web-design](../skills/web-design/SKILL.md) for Surface Modes (`Operate`, `Read`, `Stage`) and [mobile-web-ui](../skills/mobile-web-ui/SKILL.md) for handheld patterns.

### Rule 9: Unprefixed Mobile-First Styling
* Write all Tailwind CSS utility classes targeting compact handheld viewports ($360\text{px} - 430\text{px}$) directly without breakpoint prefixes.
* Breakpoint prefixes (`sm:`, `md:`, `lg:`) must strictly be used as progressive enhancements for desktop screens, never as the base styling. Enforce zero horizontal overflow on compact viewports.

### Rule 10: Dynamic Viewport Height (`dvh`)
* Never use `h-screen` or `100vh` on full-screen layouts, scanner shells, or modals.
* Always use `h-dvh` or `min-h-dvh` to prevent layout jumps and clipped action bars when mobile browser toolbars expand or collapse in Safari and Chrome.

### Rule 11: Hardware Safe-Area Insets
* Layouts must integrate hardware notch and home indicator safe areas:
  * Headers: `pt-[env(safe-area-inset-top)]`
  * Sticky footers & bottom bars: `pb-[max(0.75rem,env(safe-area-inset-bottom))]` (ensures a baseline padding buffer on devices where the inset evaluates to 0px).
  * Next.js viewport export in `src/app/layout.tsx` must include `viewportFit: 'cover'`.

### Rule 12: iOS Auto-Zoom Prevention
* All `<input>`, `<select>`, and `<textarea>` fields must enforce a minimum font size of $16\text{px}$ (`text-base` or `text-[16px]`) on mobile viewports. This prevents iOS Safari from triggering an automatic viewport zoom upon focus.

### Rule 13: Touch Ergonomics, Motion Restraint & Thumb Zone
* `src/app/globals.css` enforces `touch-action: manipulation` across interactive elements and `user-select: none` on buttons globally; keep `touch-manipulation` on custom interactive elements and explicitly apply `select-text` on copyable serials, PINs, and receipts (since `src/app/layout.tsx` sets `select-none` on `<body>`).
* Primary actionable buttons (camera controls, binding confirmation, manual serial entry) must reside in the bottom 40% of the viewport (the natural thumb zone).
* Honor `prefers-reduced-motion` for all transitions and non-essential animations; never block task completion with decorative entrance motion.

### Rule 14: State Completeness & Venue Resilience
* Every interactive workflow must explicitly handle and render `loading` (layout-stable), `empty`, `error` (actionable volunteer-friendly recovery), `offline / degraded Wi-Fi` (retry-safe), `disabled`, `focus-visible`, and `success` states without layout collapse or clipped text at `360px`.
