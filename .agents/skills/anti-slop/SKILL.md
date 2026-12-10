---
name: anti-slop
description: >-
  Review procedure for removing low-signal AI patterns from code, UI, microcopy, and docs, plus
  the mandatory 4-pass UI hardening gate (audit, distill, clarify, harden). Use before marking
  any UI change done, and when reviewing code or copy for boilerplate comments, needless
  abstractions, loose typing, swallowed errors, clutter, or hype language. Do not use for
  domain business logic, database migrations, or cryptographic verification.
---

# Anti-Slop Review Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

This skill is a procedure. The requirements it checks are owned by [code-craftsmanship](../../rules/code-craftsmanship.md), [code-quality](../../rules/code-quality.md), and [ui-ux](../../rules/ui-ux.md); cite the rule number when reporting a finding.

## 1. Code review pass

Reject on sight, citing the owning rule:

| Pattern | Rule | Fix |
|---|---|---|
| Comment narrates syntax (`// set error`, `// loop items`) | code-quality 3 | Delete it, or replace it with the reason the code exists |
| `any`, `as any`, `@ts-ignore`, `@ts-nocheck`, `Record<string, any>` | craftsmanship Gate 1 | Zod schema plus `z.infer`, or a type guard |
| Factory, provider, or wrapper around one direct call | craftsmanship Gate 2 | Inline the call; reuse the shared `src/lib` module |
| Empty or log-only `catch` on a state or security path | craftsmanship Gate 3 | Return a typed error or structured HTTP response |
| Raw request object passed to `createRow` or `updateRow` | security 5 | Map validated fields explicitly |
| New helper duplicating one in `src/lib/` or `src/components/ui/` | craftsmanship Gate 2 | Use the existing one |

## 2. Microcopy pass

- **Banned hype words** in UI labels, empty states, toasts, and release notes: Elevate, Seamless, Empower, Unlock, Next-Gen, Revolutionary, Delightful, Supercharge, Effortless.
- **Banned placeholder identities** in production defaults or examples: John Doe, Jane Smith, Acme Corp.
- **Required tone:** direct and operational. Example: "Scan a ticket stub or enter the 8-character PIN." Raw error enums (`TICKET_NOT_ACTIVATED`) are translated into one sentence that says what happened and what to do next.

## 3. Visual tells pass (public pages)

The project owner rejected early mockups as obviously AI-made. Before shipping a public page, remove these defaults unless the content truly calls for them:

- Small uppercase tracked eyebrows above headings (Rule 4), meta strings joined by middle dots, and an arrow appended to every link.
- Identical rounded cards with the same soft shadow, gradient washes, and numbered `01 / 02 / 03` markers on content that is not a sequence.
- A big number with a small label and an accent gradient as the hero.
- Decoration with no source in the event: every motif must come from the printed card, the poster, or the hall (web-design section 5).
- Fade-and-slide entrances on every section: keep one orchestrated moment per page and let other motion answer the user.
- Hand-written static HTML mockups standing in for the product: prototype in the real Next.js app with the project's libraries (`motion`, `lucide-react`, `next/font`) so the result can be judged as shipped.

## 4. 4-pass UI hardening gate

Run before marking any UI change done. Rank findings `P0` (functional, accessibility, or security break), `P1` (rule violation or mobile ergonomics), `P2` (clutter or missing state polish), `P3` (minor refinement). Fix all `P0` and `P1` before completion.

1. **audit:** Check ui-ux Rules 1-14 on every changed view, and confirm all Rule 14 states exist (`default`, `loading`, `empty`, `offline/retry`, `error`, `disabled`, `focus-visible`, `success`). Run `npm run test:e2e:browser` when the environment allows; it executes the **[checked]** rules.
2. **distill:** Remove redundant wrappers, card-in-card nesting, duplicate titles or eyebrows (Rules 4-5), decorative icons, and widgets nobody asked for.
3. **clarify:** Rewrite vague labels, raw error codes, and hype copy per section 2.
4. **harden:** At 360px, then 1280x720, 1440x790 and 1920x1080 or wider, test 80+ character project titles, long student names, `0` versus `9,999` tallies (`font-mono tabular-nums`), copyable serials (`select-text`), keyboard navigation, `aria-live` announcements, `prefers-reduced-motion`, and `409`, `429`, and network-drop responses. Also load public pages with the database unavailable (for example, a quota error): each section must degrade to placeholder content, not disappear or return a 500.

Report what each pass found and fixed, and which checks were not run.
