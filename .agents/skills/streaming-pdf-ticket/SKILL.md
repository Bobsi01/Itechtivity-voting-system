---
name: streaming-pdf-ticket
description: >-
  Procedures and module reference for low-memory vector PDF generation of 4-up A4 bingo card
  sheets with detachable voting stubs (pdfkit and qrcode), batch persistence, and resilient PDF
  download. Use when implementing, debugging, or optimizing ticket sheet generation, print
  layout, or PDF memory use. Do not use for redemption transactions, QR signing internals, or
  Realtime broadcasting.
---

# Vector PDF Ticket Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)
> **Assisted by:** OpenAI Codex and Google Gemini

Policy lives in [architecture 4-5](../../rules/architecture.md#4-data-modeling) (vector QRs, transaction ceiling, sequence allocation, Storage). Stub signing comes from [qr-crypto-idempotency](../qr-crypto-idempotency/SKILL.md).

## 1. Sheet geometry

- **Page:** A4 (`595.28 x 841.89 pt`), PDFKit `margin: 0`, 5 mm (`14.1732 pt`) computed margins, 4 cards per page in a 2x2 grid (`283.467 x 406.772 pt` each), dashed cut lines at `CUT_VERTICAL_X = 297.64` and `CUT_HORIZONTAL_Y = 420.945`, plus corner crop ticks.
- **Card sections, top to bottom:**
  - Header (42 pt): title, department subtitle, `#cardSerial` (`B27-B<batch>-<seq>`).
  - Booth grid (240 pt): 8 columns x 7 rows mapping to `CS-01`..`CS-52` via `getBoothCode(row, col)`, with a central 2x2 master block (columns 3-4, rows 2-3) holding `CSD`, a 44.5 pt QR encoding `MASTER:${cardSerial}`, and the serial.
  - Demographic line (18 pt): `Name` and `Program/Yr/Sec`, above the perforation.
  - Six stubs (`CARD_WIDTH_PT / 6` wide), each with a 32 pt vector QR (`encodeStubPayload`), `#stubSerial`, `PIN:<8 chars>`, `SLOT <n>`, the award title, and a `VOTE` watermark.
- **QR drawing:** `renderVectorQR` draws modules with `doc.rect(...).fill()` at error correction `M`, wrapped in `doc.save()` / `doc.restore()`.

## 2. Modules (`src/lib/pdf/`)

| Module | Key exports | Responsibility |
|---|---|---|
| `a4-geometry.ts` | `A4_WIDTH_PT`, `A4_HEIGHT_PT`, `CARDS_PER_SHEET`, `CUT_VERTICAL_X`, `CUT_HORIZONTAL_Y`, `getCardQuadrantBounds`, `getCardInternalLayout` | Point dimensions and section bounds |
| `booth-grid.ts` | `getBoothCode(row, column)` | Grid cell to booth code; `null` for master QR cells |
| `vector-qr.ts` | `renderVectorQR(doc, text, x, y, size)` | Vector QR renderer |
| `a4-sheet-renderer.ts` | `drawSheetGuidelines`, `renderSingleCardQuadrant`, `generateA4BingoPdfBuffer` | Full sheet buffer, optional `boothLogos` |
| `local-generator.ts` | `generateCardBatch(params)` | Sequence, logos, render, upload, persistence (imports `MAX_BATCH_CARDS` from `src/lib/db/tablesdb.ts`) |

```typescript
import { generateA4BingoPdfBuffer } from '@/lib/pdf/a4-sheet-renderer';

const { buffer, totalSheets, totalCards } = await generateA4BingoPdfBuffer({
  batchNumber,
  startCardNumber,
  totalCards: requestedCards,
  awardsList,
  secretKey,
  boothLogos, // optional raw PNG/JPEG buffers from booth-logos
});
```

## 3. Batch generation procedure (`generateCardBatch`)

1. Validate the request: a multiple of 4, between 4 and `MAX_BATCH_CARDS`.
2. Reserve `batchNumber` with `incrementRowColumn` on `sequence_counters`.
3. Create the `pdf_batches` row with status `GENERATING`.
4. Download raw booth logos (`downloadBoothLogoFromAppwrite`) and render with `generateA4BingoPdfBuffer`. Only PNG and JPEG print (`detectPrintableImage`); the result lists the other booths with a logo in `unprintedLogoCodes`, and the production page warns about them without failing the batch.
5. Upload with `uploadBatchPdfToAppwrite` (required outside `NODE_ENV === 'development'`).
6. In one `runTablesDbTransaction`, bulk `createRows` for `bingo_cards` and `ticket_stubs` and mark the batch `COMPLETED`; on failure mark it `FAILED`.

**Serverless parity.** `functions/generate-bingo-pdf/src/main.js` duplicates geometry, `getBoothCode`, `MAX_BATCH_CARDS`, QR level `M`, sequence reservation, and signing. Change both together. Known difference: the function does not embed booth logos.

## 4. Download procedure (`src/app/api/production/files/[filename]/route.ts`)

1. Require `PRODUCTION` or `ADMIN` and a safe filename.
2. Integrity gate: batch status `COMPLETED` and persisted card count equal to `totalCards`, else `409 BATCH_NOT_READY`.
3. Deliver from Appwrite Storage by `fileId`. In development only, a batch with no `fileId` uses its file in `storage/private-pdfs`. Otherwise rebuild from the `pdf_batches` parameters with booth logos (`loadAllPrintableBoothLogos`); a rebuild is never written to disk, because a leftover file with the same name can belong to another database.
4. Set the framing exception from [security 6](../../rules/security.md#6-sessions-headers-and-secrets) on the response so the in-app preview can embed it.

## 5. Verification

`npm run test:pdf` and `npm run test:e2e:flow`.
