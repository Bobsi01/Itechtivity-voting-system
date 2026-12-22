---
trigger: glob
globs: "**/*.ts, **/*.tsx, **/*.js, **/*.mjs"
description: "Naming, vertical spacing, phase order, and comment policy for all TypeScript and JavaScript."
---

# Code Quality and Readability Rules

Code must be approachable for university students and peer reviewers without compromising security. This file owns naming, formatting, comments, and file structure. Typing and error handling belong to [code-craftsmanship](code-craftsmanship.md); a worked example and pre-commit checklist are in the [code-quality skill](../skills/code-quality/SKILL.md).

## 1. Naming

| Element | Format | Requirement | Good | Bad |
|---|---|---|---|---|
| Functions and methods | `camelCase` | Starts with an active verb | `verifyStubSignature`, `calculateBoothRankings` | `stubCheck`, `doStuff` |
| Variables and properties | `camelCase` | Full words; single letters only for loop indices | `ticketStubSerial`, `boothIdentifier` | `s`, `bId`, `temp` |
| Types, interfaces, components | `PascalCase` | Descriptive noun phrase, no `I` prefix | `TicketStubPayload`, `ScannerViewfinder` | `ticket_payload`, `IScannerProps` |
| Constants and environment variables | `UPPER_SNAKE_CASE` | Module-level fixed values | `MAX_BATCH_CARDS`, `EVENT_HMAC_SECRET` | `maxAwards` |
| API error codes | `UPPER_SNAKE_CASE` string | Stable and specific | `TICKET_ALREADY_REDEEMED` | `error1` |

## 2. Formatting and Vertical Spacing

### 2.1 Function Opening Line

Leave one empty line after a function's opening brace, then separate execution phases with single blank lines. This is a project convention that no linter enforces yet (see [OI-10](../README.md#open-issues)); reviewers check it, and it applies to new and substantially rewritten functions.

### 2.2 Phase Order

Separate code into visual paragraphs in this order where the phases exist:

1. Input extraction and sanity checks.
2. Cryptographic or mathematical validation.
3. Database query or mutation.
4. Telemetry, event emission, or cache update.
5. Response construction.

## 3. Commenting Quality Standards

- Write one or two sentences that explain why: a business constraint, security invariant, or failure mode.
- Never narrate syntax (`// check`, `// insert`, `// loop through items`).
- Never write history or narrative essays in comments; that belongs in commit messages.

```typescript
// Verify buffer lengths match first: timingSafeEqual throws on mismatched lengths
if (expectedBuffer.byteLength !== signatureBuffer.byteLength) {
  return false;
}
```

## 4. Structure

- Files follow a traceable lifecycle: `Input -> Validation -> State check -> Persistence -> Event broadcast -> Response`.
- No monkey-patching, dynamic property injection, or clever language tricks.
- Security checks stay explicit and visible in the code path.
