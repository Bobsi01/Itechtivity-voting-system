---
name: code-quality
description: >-
  Enforces guidelines and formatting standards for student-friendly, maintainable code.
  Use when structuring functions, adding spacing, writing balanced comments, or reviewing
  naming conventions. Do not use for security verification, cryptography, or Appwrite configuration.
---

# Code Quality & Readability Runbook

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Core Objectives
This skill implements the formatting and readability standards in [.agents/rules/code-quality.md](../../rules/code-quality.md) so university students and peer reviewers can trace every code path without hidden abstractions, while preserving the security invariants in [.agents/rules/security.md](../../rules/security.md).

---

## 2. Naming Conventions Reference

| Element | Format | Rule | Example |
|---|---|---|---|
| **Functions / Handlers** | `camelCase` | Start with an active verb | `bindPurchasedCards`, `verifyStubPayload` |
| **Variables / Properties** | `camelCase` | Full words, no cryptic abbreviations | `selectedAwardCategory`, `normalizedSerials` |
| **Types / Interfaces** | `PascalCase` | Descriptive noun phrase | `TicketRedemptionReceipt`, `BoothSummary` |
| **Components** | `PascalCase` | Descriptive component name | `LiveTallyBoard`, `QrScanner` |
| **Constants / Env** | `UPPER_SNAKE_CASE` | Strict uppercase with underscores | `MAX_BATCH_CARDS`, `EVENT_HMAC_SECRET` |

---

## 3. The Vertical Spacing & Formatting Mannerism

Leave a single empty line immediately after every function opening brace `{`, and separate distinct execution phases with single blank lines. The condensed Appwrite TablesDB example below mirrors the active cashier POS card-binding pattern in `src/app/api/registration/bind/route.ts` (batch activation was permanently retired in `V1.0.19`):

```typescript
import { Query } from 'node-appwrite';
import {
  CardStatus,
  CORE_TABLES,
  runTablesDbTransaction,
  type BingoCardRow,
} from '@/lib/db/tablesdb';

interface NormalizeBindInput {
  cardSerials: string[];
  staffUserId: string;
}

type NormalizeBindResult =
  | { success: true; cardIds: string[] }
  | { success: false; error: string };

export async function verifyGeneratedCardsForBind(
  input: NormalizeBindInput
): Promise<NormalizeBindResult> {

  // Phase 1: Normalize and deduplicate scanned serials before touching TablesDB
  const normalizedSerials = Array.from(
    new Set(
      input.cardSerials.map((serial) =>
        serial.trim().toUpperCase().replace(/^(#|MASTER:|M-)/i, '').trim()
      )
    )
  );
  if (normalizedSerials.length === 0) {
    return { success: false, error: 'NO_CARDS_PROVIDED' };
  }

  // Phase 2: Validate card states inside an atomic Appwrite TablesDB OCC transaction
  try {
    return await runTablesDbTransaction<NormalizeBindResult>(async (tx) => {

      const cardList = await tx.tablesDB.listRows<BingoCardRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        queries: [Query.equal('cardSerial', normalizedSerials), Query.limit(normalizedSerials.length)],
      });
      if (cardList.rows.length !== normalizedSerials.length) {
        return { success: false, error: 'MISSING_CARDS' };
      }

      // Reject any non-GENERATED card so leaked or already-sold cards cannot be rebound
      const invalidCards = cardList.rows.filter((card) => card.status !== CardStatus.GENERATED);
      if (invalidCards.length > 0) {
        return { success: false, error: 'ALREADY_ACTIVE' };
      }

      return { success: true, cardIds: cardList.rows.map((card) => card.$id) };
    });
  } catch (error) {
    console.error('Card bind verification failed:', error);
    return { success: false, error: 'REGISTRATION_BIND_FAILED' };
  }
}
```

For the full production registration POS flow (including `event_config` gate checks, `card_activations` single-bind lock rows, `ticket_stubs` cascade activation, `demographic_stats`, `stageIdempotencyReceipt`, and `recordAuditLog`), inspect `src/app/api/registration/bind/route.ts`.

---

## 4. Balanced Commenting Standard

* Explain **why** a business constraint, security invariant, or concurrency guard exists in 1–2 sentences.
* Never narrate syntax (`// increment counter`) and never write multi-paragraph history essays.
* Example:
  ```typescript
  // Reject unactivated stubs to prevent unauthorized voting from leaked print batches
  if (stubRecord.status !== 'ACTIVATED') {
    return { success: false, error: 'TICKET_NOT_ACTIVATED' };
  }
  ```

---

## 5. Pre-Commit Quality Checklist

- [ ] Does every function start with a clear, active verb?
- [ ] Are variable names self-explanatory without ambiguous single-letter shortcuts?
- [ ] Is there an intentional empty line after every function opening brace `{` and vertical spacing between phases?
- [ ] Are comments concise, purposeful, and explaining the "why"?
- [ ] Are all Appwrite TablesDB mutations routed through `runTablesDbTransaction` with Zod validation, HMAC checks, and audit logging per `.agents/rules/security.md`?
- [ ] Are zero emojis present in code, comments, or UI templates?
