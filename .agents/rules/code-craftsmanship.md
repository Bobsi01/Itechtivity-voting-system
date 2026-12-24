---
trigger: glob
globs: "**/*.ts, **/*.tsx, **/*.js, **/*.mjs"
description: "Strict typing, abstraction limits, and error-handling policy for all TypeScript and JavaScript."
---

# Code Craftsmanship Rules

This file owns typing, abstraction, and error-handling policy. Naming, formatting, and comment style belong to [code-quality](code-quality.md). The review procedure is the [anti-slop](../skills/anti-slop/SKILL.md) skill.

## Gate 1: Strict Typing, Zero Type Escapes

- Banned: `any`, `as any`, `unknown as any`, `Record<string, any>`, `@ts-ignore`, `@ts-nocheck`, and `@ts-expect-error` used to silence a real type error.
- Validate all external data (request bodies, query strings, scanned payloads, registration forms, Realtime payloads, third-party responses) with Zod and derive types with `z.infer`. Narrow `unknown` through a schema or type guard, never through a cast.

## Gate 2: Concrete Implementations Over Abstractions

- No factory wrappers, provider managers, dependency-injection containers, or single-use micro-utilities.
- Prefer direct Route Handlers and Server Components that call the shared domain modules (`src/lib/db/tablesdb.ts`, `src/lib/crypto/stub-tokens.ts`, `src/lib/security/*`, `src/lib/audit/log.ts`). Keep security checks visible in the handler, not hidden in a wrapper.
- Reuse an existing helper before writing a new one; search `src/lib/` and `src/components/ui/` first.

## Gate 3: Explicit Error Handling

- No empty or log-only catch blocks on paths that affect state or security. A catch either returns a typed error result, maps to a structured HTTP response (`{ success: false, error: 'UPPER_SNAKE_CODE' }` with an accurate status), or rethrows a domain error.
- The single permitted best-effort case is a non-critical side effect after a committed transaction (for example a Realtime broadcast or cache trigger): it may catch and log a warning with context, because failing it must not undo the commit.
- Never return raw error objects, stack traces, or database messages to clients ([security 6](security.md#6-sessions-headers-and-secrets)).

## Gate 4: No Low-Signal Comments

Comments explain non-obvious constraints, invariants, formulas, or failure modes, and never narrate syntax. The standard and examples are in [code-quality 3](code-quality.md#3-commenting-quality-standards).
