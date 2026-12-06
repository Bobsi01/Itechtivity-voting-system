---
name: anti-slop
description: >-
  Enforces clean, high-signal, anti-slop craftsmanship in code, UI design, microcopy, and
  documentation. Use when writing, refactoring, or reviewing code and UI to eliminate generic AI
  boilerplate, placeholder comments, unneeded abstractions, loose typing, card-in-card clutter,
  hype copy, and incomplete UI states. Do not use for implementing domain-specific business logic,
  database migrations, or cryptographic verification.
---

# Anti-Slop Engineering & Clean Craftsmanship Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Principles
This skill provides concrete checks to eliminate low-signal AI patterns ("slop") while preserving [.agents/rules/code-craftsmanship.md](../../rules/code-craftsmanship.md), [.agents/rules/code-quality.md](../../rules/code-quality.md), and [.agents/rules/ui-ux.md](../../rules/ui-ux.md).

---

## 2. Code Slop Checklist (Reject on Sight)

### 2.1 The "Obvious Comment" Anti-Pattern
Never narrate syntax (`// Set error state`, `// Loop through items`). Write concise 1–2 sentence comments only for non-obvious invariants, security guards, or failure modes.

### 2.2 The "Any" & Type Coercion Escape Hatch
Never use `any`, `unknown as any`, `Record<string, any>`, `@ts-ignore`, or `@ts-nocheck`. Validate external inputs with strict Zod schemas matching the actual Appwrite ID and token formats:

```typescript
// GOOD: Explicit Zod schemas aligned with src/app/api/vote/route.ts & src/lib/crypto/stub-tokens.ts
import { z } from 'zod';

export const VoteRequestSchema = z.object({
  qrPayload: z.string().min(5).max(512),
  boothId: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_.-]+$/),
});

export const StubSignatureSchema = z.object({
  stubSerial: z.string().regex(/^[A-Z0-9]+-[A-Z0-9]+-[0-9]{4}-S[1-6]$/),
  signature: z.string().length(24),
});

export type VoteRequestPayload = z.infer<typeof VoteRequestSchema>;
```

### 2.3 The "Over-Engineered Micro-Abstraction" Trap
* Do not create multi-layered factory wrapper classes or dependency-injection containers for direct TablesDB transactions.
* Place cohesive domain logic in dedicated modules (`src/lib/db/tablesdb.ts`, `src/lib/crypto/stub-tokens.ts`, `src/lib/security/idempotency.ts`, `src/lib/audit/log.ts`) and keep security checks visible directly inside Next.js Route Handlers (`src/app/api/**/route.ts`).

### 2.4 The "Swallowed Catch" Vulnerability
Never write empty `catch {}` blocks or `catch (e) { console.log(e); }`. Always log structured context and return a typed error result or HTTP status (e.g., `NextResponse.json({ success: false, error: 'VOTE_PROCESSING_ERROR' }, { status: 500 })`).

---

## 3. UI & Microcopy Anti-Slop Rules

Enforce [.agents/rules/ui-ux.md](../../rules/ui-ux.md) (Rules 1–14, especially Rules 2–5: zero chromatic backgrounds behind text/icons, no decorative gradients, no redundant eyebrows, no repeated headings/subtitles) plus these anti-slop structural and copy guardrails:

* **No Card-in-Card Nesting or Heavy Drop Shadows:** Do not nest bordered/rounded cards inside cards or stack `shadow-md`/`shadow-lg` on neutral utility surfaces. Use 1px hairline dividers (`divide-y divide-neutral-200`, `border-b`) and spacing rhythm instead.
* **No Generic AI Marketing Copy:** Ban hype buzzwords and filler phrases across UI labels, empty states, toasts, and release notes:
  - Forbidden words: *"Elevate"*, *"Seamless"*, *"Empower"*, *"Unlock"*, *"Next-Gen"*, *"Revolutionary"*, *"Delightful"*, *"Supercharge"*, *"Effortless"*.
  - Forbidden placeholders: generic fake names (*"John Doe"*, *"Jane Smith"*, *"Acme Corp"*) in production defaults or examples.
  - Required tone: direct, concrete, volunteer-ready operational wording (e.g., *"Scan a ticket stub or enter the 8-character PIN."* instead of *"Seamlessly unlock effortless voting."*).

---

## 4. UI State Completeness & 4-Pass Hardening Gate

Before marking any UI change done, run this structured 4-pass check (prioritizing fixes `P0` = functional/a11y/security break, `P1` = mobile ergonomics/rule violation, `P2` = visual clutter/state polish, `P3` = minor refinement):

1. **`audit` (Policy & State Completeness):**
   * Verify `.agents/rules/ui-ux.md` Rules 1–14 (plus `src/lib/test/standards-checker.ts` checks: zero emojis, zero chromatic `bg-*` fills including `-50`/`-950`/opacity classes, `>= 44x44px` touch targets, `>= 16px` mobile inputs, zero horizontal overflow).
   * Verify every interactive view covers all required states: `default`, `loading`, `empty`, `offline/retry`, `error`, `disabled`, `focus-visible`, and `success`.
2. **`distill` (Subtract Clutter):**
   * Remove redundant wrappers, card-in-card nesting, duplicate titles/eyebrows, unused decorative icons, and unrequested dashboard widgets.
3. **`clarify` (Sharpen Microcopy):**
   * Replace vague labels, raw internal error enums, or AI hype copy with concise, actionable text telling students and event staff exactly what happened and what to do next.
4. **`harden` (Stress-Test Edge Cases):**
   * Test `360px` handheld width with long capstone project titles (80+ chars), long student names, `0` tallies vs. `9,999` tallies (`font-mono tabular-nums`), copyable serials (`select-text`), keyboard navigation, `aria-live` scan announcements, `prefers-reduced-motion`, and `409`/`429`/network-drop responses.
