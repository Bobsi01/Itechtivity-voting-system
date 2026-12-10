---
name: code-quality
description: >-
  Worked example and pre-commit checklist for the project's naming, vertical spacing, phase
  ordering, and commenting conventions. Use when writing a new function or module, restructuring
  one, or reviewing formatting and comments. Do not use for security verification,
  cryptography, or Appwrite configuration.
---

# Code Quality Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

The conventions are defined in [code-quality](../../rules/code-quality.md) (naming table, spacing, phases, comments). This skill shows them applied and gives a checklist.

## 1. Worked example

A condensed version of the card check in `src/app/api/registration/bind/route.ts`. It shows formatting only; the real handler also enforces the gates, locks, and receipts from [security 2-3](../../rules/security.md#2-state-machines-and-atomic-single-redemption).

```typescript
import { Query } from 'node-appwrite';
import {
  CardStatus,
  CORE_TABLES,
  runTablesDbTransaction,
  type BingoCardRow,
} from '@/lib/db/tablesdb';

interface BindVerificationInput {
  cardSerials: string[];
}

type BindVerificationResult =
  | { success: true; cardIds: string[] }
  | { success: false; error: string };

export async function verifyGeneratedCardsForBind(
  input: BindVerificationInput
): Promise<BindVerificationResult> {

  // Phase 1: normalize and deduplicate scanned serials before touching TablesDB
  const normalizedSerials = Array.from(
    new Set(input.cardSerials.map((serial) => serial.trim().toUpperCase()))
  );
  if (normalizedSerials.length === 0) {
    return { success: false, error: 'NO_CARDS_PROVIDED' };
  }

  // Phase 3: read card states inside a transaction so the check matches the later write
  try {
    return await runTablesDbTransaction<BindVerificationResult>(async (tx) => {

      const cardList = await tx.tablesDB.listRows<BingoCardRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        queries: [Query.equal('cardSerial', normalizedSerials), Query.limit(normalizedSerials.length)],
        transactionId: tx.transactionId,
      });
      if (cardList.rows.length !== normalizedSerials.length) {
        return { success: false, error: 'MISSING_CARDS' };
      }

      // Only GENERATED cards may be bound, so leaked or already-sold cards cannot be rebound
      const unbindableCards = cardList.rows.filter((card) => card.status !== CardStatus.GENERATED);
      if (unbindableCards.length > 0) {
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

What to notice: blank line after each function's opening brace, phases separated by blank lines and labeled only where the label adds meaning, verb-first function name, full-word variables, comments that state a reason, and a typed error result instead of a swallowed catch.

## 2. Pre-commit checklist

- [ ] Every function name starts with an active verb; every variable is a full word.
- [ ] One blank line follows each new function's opening brace; phases are separated by blank lines.
- [ ] Every comment explains why, in one or two sentences.
- [ ] No `any` or type-escape comments; external input passes through Zod.
- [ ] Every catch returns a typed result, maps to a structured response, or rethrows.
- [ ] No emojis in code, comments, or strings.
