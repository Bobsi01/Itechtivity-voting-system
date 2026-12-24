---
name: mobile-web-ui
description: >-
  Handheld implementation patterns for this repository (360-430px, mobile Safari, Android
  Chrome): app shells, safe areas, thumb-zone placement, virtual-keyboard forms, the camera
  scanner, multi-sensory feedback, bottom sheets, and offline-safe states. Use when building or
  changing any screen used on a phone, especially exhibitor and registration flows. Do not use
  for Route Handlers, database migrations, or cryptographic verification.
---

# Mobile Web UI Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

Requirements are [ui-ux Rules 6-14](../../rules/ui-ux.md#2-booth-ergonomics); this skill shows how to meet them. Pair it with [web-design](../web-design/SKILL.md) for styling and finish with the [anti-slop](../anti-slop/SKILL.md) gate.

## 1. What the root layout already does

Check `src/app/layout.tsx` and `src/app/globals.css` before adding wrappers:

- `viewport` sets `viewportFit: 'cover'`, `maximumScale: 1`, and `userScalable: false`.
- `<body>` is `min-h-dvh ... select-none`; its child wrapper already pads `pt-[env(safe-area-inset-top)]` and `pb-[max(0.75rem,env(safe-area-inset-bottom))]`. Do not double-pad full-page content.
- `globals.css` applies `touch-action: manipulation` to `button, a, input, select, textarea`, `user-select: none` to buttons, and a global `:focus-visible` outline.

Consequence: every copyable serial, PIN, receipt ID, and table value needs `select-text` (Rule 13).

## 2. Full-screen shell (Rules 10-11)

Use for scanner screens or drawers that own the whole viewport:

```tsx
export default function MobileAppShell({ children }: { children: React.ReactNode }) {

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-neutral-50 text-neutral-900">
      <header className="flex-none bg-(--field) text-(--on-field)">
        <div className="flex h-14 items-center justify-between px-4">
          <span className="text-sm font-bold uppercase tracking-wider">Itechtivity 2027</span>
          <span className="select-text rounded-full bg-(--spot) px-2 py-0.5 font-mono text-xs font-semibold text-(--ink)">
            CS-01
          </span>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-3">{children}</main>
    </div>
  );
}
```

## 3. Thumb zone (Rules 6 and 13)

| Zone | Contents |
|---|---|
| Bottom 40% | Primary actions: start camera, scan image, manual entry, confirm bind |
| Middle 35% | Live tally, active award list, recent scan log |
| Top 25% | Header, booth identity, sign-out |

Expand small icons to the 44px target with padding (`p-3`) rather than enlarging the glyph.

## 4. Forms and virtual keyboards (Rule 12)

The keyboard takes 40-50% of the viewport, so keep the active field and its submit button visible above it.

| Field | Attributes |
|---|---|
| Card or stub serial, student number | `inputMode="text"`, `autoCapitalize="characters"`, `enterKeyHint="done"` (`inputMode="numeric"` for digit-only fields) |
| Email login | `inputMode="email"`, `autoCapitalize="none"`, `autoComplete="email"` |

All fields use `text-base` (desktop may step down with `sm:text-sm`).

## 5. Camera scanner and feedback (Rule 8)

- Scanning uses native `getUserMedia` plus `jsQR` in `src/components/ui/qr-scanner.tsx`, with photo-upload decoding and manual `<stubSerial>.<PIN>` entry (`src/components/exhibitor/mobile-scanner.tsx`). Do not use `html5-qrcode` in `src/`; it is still declared in `package.json` but unused (see [OI-8](../../README.md#open-issues)).
- The camera reads a code again every 250 ms while it is in view. Pass camera reads through `createRepeatGuard` (`src/lib/scanner/repeat-guard.ts`) and settle a code only on a final answer (status below 500), so a held stub is submitted once and a network failure still retries. Typed entries and photos skip the guard, and only a running request holds them back (`gateScan` in `src/lib/scanner/scan-gate.ts`); say so when it does.
- Decode only the square the person sees, and only a code found alone (`coverCrop` and `readSoleQr` in `src/lib/scanner/frame.ts`). The camera also waits for the same code in two frames in a row (`createSteadyReader`). jsQR alone picks one of two stubs in some frames. Each screen passes `hint` to say which single code to show.
- Keep the viewfinder compact (`aspect-square max-w-[280px]`) so camera switch, upload, and manual entry stay in the thumb zone.
- Import feedback from `@/lib/scanner/feedback`; never write Web Audio or `navigator.vibrate` code in components:
  - `playAudioFeedback(isSuccess)`: two-tone chime on success, low buzz on rejection; closes its `AudioContext`.
  - `triggerHapticFeedback(isSuccess)` (alias `triggerHaptic`): `[80]` ms on success, `[120, 80, 120]` ms on rejection.
  - `triggerMultiSensoryFeedback(isSuccess)`: both together.
- Pair with a status region: `aria-live="assertive"` for rejections, `aria-live="polite"` for confirmations, monochrome borders, and `lucide-react` icons.

## 6. Bottom sheets

For manual entry, receipts, or filters: anchor to the bottom with `rounded-t-xl border-t border-neutral-300 bg-white`, pad with `pb-[max(0.75rem,env(safe-area-inset-bottom))]`, add a handle (`mx-auto my-2 h-1 w-12 rounded-full bg-neutral-300`), use `min-h-11` controls, and auto-focus a `text-base` input.

On public pages, `src/components/public/filter-select.tsx` already implements this sheet for single-choice filters (listbox semantics, arrow keys, Home, End, Enter and Escape; focus returns to the trigger). Reuse it instead of a native `<select>` when the options are long or need the page's styling.

## 7. Public page patterns

- **Sticky view tabs.** Keep the tab bar outside the masthead so `position: sticky` can pin it for the whole page, and set `--sticky-offset` on the page so sticky docks and `scroll-margin-top` clear it. On desktop the bar scrolls normally.
- **Overflow menu.** Secondary page links (event home, check your card, projects) go behind the three-dot `public-menu.tsx`: a 44px button, a dimmed backdrop, Escape and outside taps to close, and focus moved into the menu.
- **Scroll stories.** A sticky illustration with steps scrolling under it (`voting-story.tsx`):
  - Pick the active step from positions: the step nearest the middle of the area below the sticky element.
  - Settle to that step on `scrollend` (70ms idle fallback, and wait for `touchend`).
  - Size each step about 60dvh on phones, and test scrolling both down and back up.

## 8. States under venue conditions (Rule 14)

- **Loading:** reserve height or show monochrome skeletons so thumb-zone buttons never move.
- **Empty:** one line stating what is missing and the next action.
- **Offline:** keep the pending payload and its `Idempotency-Key`; retry with the same key so a Wi-Fi drop never double-counts or loses a vote.
- **API errors:** map `TICKET_ALREADY_REDEEMED`, `TICKET_NOT_ACTIVATED`, `CARD_VOIDED`, `VOTING_IS_CLOSED`, `RATE_LIMIT_EXCEEDED`, and similar codes to one instruction with `describeApiError` (`src/lib/http/api-error.ts`); add new codes there. Admin, production and presentation screens call `staffFetch`, which opens sign-in when the session ended. The desk and the booth scanner use plain `fetch` so typed entries survive; when `needsSignIn` they show `SignInAgain` (`src/components/staff/sign-in-again.tsx`), which opens sign-in in a new tab. Keep the `Idempotency-Key` when `keepsRequestKey` says the answer did not settle it. The booth words its refusals with `describeVoteFailure` (`src/lib/scanner/vote-failure.ts`).
- **Long text:** `min-w-0` plus `truncate` or `break-words` on titles and names inside flex and grid rows.

Test at 360px before desktop; `npm run test:e2e:browser` runs the headless matrix.
