---
name: mobile-web-ui
description: >-
  Procedures and component patterns for architecting mobile-first web app UIs with Next.js
  and Tailwind CSS. Use when building handheld viewport layouts (360px-430px), dynamic viewport
  shells (dvh), safe-area insets, mobile touch ergonomics, bottom sheets, mobile camera scanner
  viewfinders, or virtual keyboard form interactions. Do not use for Route Handlers,
  database migrations, or cryptographic verification.
---

# Mobile-First Web App UI Engineering Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

This skill defines handheld implementation patterns (`360px–430px`, mobile Safari, Android Chrome) under [.agents/rules/ui-ux.md](../../rules/ui-ux.md) (Rules 1–14) and pairs with [web-design](../web-design/SKILL.md) (Surface Modes) and [anti-slop](../anti-slop/SKILL.md) (4-pass hardening gate). Do not duplicate or weaken Rules 1–14; zero emojis and zero chromatic backgrounds behind text/icons remain mandatory.

---

## 1. Viewport, Safe Areas & Selection Scope

### 1.1 Dynamic Viewport Height (`dvh`)
Never use `h-screen` or `100vh` on full-screen layouts, scanner shells, or drawers. Always use `h-dvh` or `min-h-dvh`:

```tsx
export default function MobileAppShell({ children }: { children: React.ReactNode }) {

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-neutral-50 text-neutral-900">
      <header className="flex-none border-b border-neutral-200 bg-white pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center justify-between px-4">
          <span className="text-sm font-bold uppercase tracking-wider">Itechtivity 2027</span>
          <span className="rounded border border-neutral-300 px-2 py-0.5 font-mono text-xs font-medium">
            CS-01
          </span>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {children}
      </main>
    </div>
  );
}
```

### 1.2 Root Layout & Safe-Area Reality (`src/app/layout.tsx` & `src/app/globals.css`)
* `src/app/layout.tsx` exports `viewport` with `viewportFit: 'cover'` and wraps `{children}` with `pt-[env(safe-area-inset-top)]` and `pb-[max(0.75rem,env(safe-area-inset-bottom))]`.
* **Zoom policy note:** `src/app/layout.tsx` currently sets `maximumScale: 1` and `userScalable: false` for kiosk lock-in. Do not tighten zoom restrictions further, and strictly preserve Rule 7 contrast and Rule 12 `16px` input sizing so users do not need to zoom to read or type.
* **Critical `select-none` warning:** `src/app/globals.css` enforces `touch-action: manipulation` on `button, a, input, select, textarea` and `user-select: none` on `button`, while `src/app/layout.tsx` currently applies `select-none` globally on `<body>`. Therefore, every copyable serial (`cardSerial`, `stubSerial`), manual PIN, receipt ID, and table cell **must** explicitly include `select-text`.

---

## 2. Touch Ergonomics & Thumb Zone

* **44x44px Minimum Hit Target (Rule 6):** Apply `min-h-11 min-w-11` (`min-h-[44px] min-w-[44px]`) to every button, link, tab, icon trigger, and form control. Expand small `20x20px` icons with `p-3`.
* **Thumb-Zone Reachability:**
  - **Bottom 40% (Natural Thumb Zone):** Primary actions ("Start Camera Scanner", "Scan QR Image", "Manual Stub Entry", "Confirm Bind").
  - **Middle 35% (Stretch Zone):** Live tallies, active award list, recent scan log.
  - **Top 25% (Hard-to-Reach):** Persistent header, booth identity, sign-out.
* **Tactile Feedback:** Pair `touch-manipulation`, `select-none`, and `active:scale-[0.98] transition-transform` (or `active:bg-neutral-800`) on rapid-tap booth controls.

---

## 3. Mobile Forms & Virtual Keyboards

Virtual keyboards consume 40%–50% of handheld viewport height.
* **Mandatory `>= 16px` Inputs (Rule 12):** Enforce `text-base` (or `text-base sm:text-sm`) on every `<input>`, `<select>`, and `<textarea>` to prevent iOS Safari focus auto-zoom (checked by `auditInputFontSize` in `src/lib/test/standards-checker.ts`). Use `placeholder:text-neutral-500` (never `text-neutral-400`).
* **Ergonomic Keyboard Hints:** Always set `inputMode`, `autoCapitalize`, and `enterKeyHint`:
  - Card/stub serials & student numbers: `inputMode="text"`, `autoCapitalize="characters"`, `enterKeyHint="done"` (or `inputMode="numeric"` for numeric-only fields).
  - Email login: `inputMode="email"`, `autoCapitalize="none"`, `autoComplete="email"`.

---

## 4. Camera Viewfinder & Multi-Sensory Feedback

### 4.1 Native `getUserMedia` + `jsQR` (`src/components/ui/qr-scanner.tsx`)
* Production scanning uses native `navigator.mediaDevices.getUserMedia` + `jsQR` with `decodeQrImage` photo upload fallback and manual `<stubSerial>.<PIN>` entry (`src/components/exhibitor/mobile-scanner.tsx`). **Never reintroduce `html5-qrcode`.**
* Keep the active viewfinder compact (`aspect-square max-w-[280px]`) so camera switch, photo upload fallback, and manual entry toggle stay reachable in the bottom thumb zone.

### 4.2 Multi-Sensory Feedback Contract (`src/lib/scanner/feedback.ts`)
Do not duplicate Web Audio or `navigator.vibrate` code inside components. Import directly from `@/lib/scanner/feedback`:
* `playAudioFeedback(isSuccess: boolean)` — dual-tone chime (`880Hz -> 1174Hz`) on success; sawtooth `220Hz` buzz on rejection; closes `AudioContext` on end.
* `triggerHapticFeedback(isSuccess: boolean)` (alias `triggerHaptic`) — `[80]` ms pulse on success; `[120, 80, 120]` ms triple pulse on rejection.
* `triggerMultiSensoryFeedback(isSuccess: boolean)` — triggers both acoustic and haptic signals together.
* Pair with an accessible visual status region (`role="status"` / `aria-live="assertive"` for rejections, `aria-live="polite"` for confirmations) using monochrome borders (`border-neutral-900` / `border-neutral-300`) and `lucide-react` icons.

---

## 5. Mobile Bottom Sheets & Drawers

For manual serial entry, receipts, or mobile filters:
* Anchor to bottom with `rounded-t-xl`, monochrome border (`border-t border-neutral-300 bg-white`), and `pb-[max(0.75rem,env(safe-area-inset-bottom))]`.
* Include a subtle monochrome handle (`w-12 h-1 bg-neutral-300 rounded-full mx-auto my-2`), `min-h-11` close/submit controls, and auto-focused `text-base` inputs.

---

## 6. Mobile State Completeness & Venue Wi-Fi Resilience (Rule 14)

Every handheld workflow must survive dim lighting, intermittent exhibition Wi-Fi, and narrow `360px` screens:
* **Loading:** Reserve container height or render monochrome skeletons so buttons in the thumb zone never shift under a volunteer's thumb while loading.
* **Empty:** Render a single clear monochrome line stating what is missing and the next action (no decorative illustrations or emojis).
* **Offline / Degraded Network:** Preserve the pending scan payload and `Idempotency-Key` so retrying after a Wi-Fi blip replays safely instead of double-counting or losing the vote; surface a concise retry prompt.
* **Structured API Errors (`400`, `403`, `409`, `429`):** Translate internal codes (`TICKET_ALREADY_REDEEMED`, `TICKET_NOT_ACTIVATED`, `VOTING_IS_CLOSED`, `RATE_LIMIT_EXCEEDED`) into direct, single-sentence instructions for booth staff.
* **360px Overflow Guard:** Apply `min-w-0` + `truncate` (or `break-words`) on long capstone project titles, team member names, and student names inside flex/grid rows; test at `360px` before desktop (`npm run test:e2e:browser` when running the full headless matrix).
