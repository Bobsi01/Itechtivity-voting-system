---
name: streaming-pdf-ticket
description: >-
  Procedures for low-memory vector PDF generation of 4-up A4 Bingo Card quadrant sheets and
  perforated voting stubs with vector QR codes using pdfkit and qrcode. Use when implementing,
  debugging, or optimizing ticket sheet generation, printing layouts, or memory usage. Do not use
  for ticket redemption transactions, QR cryptographic signing, or real-time vote broadcasting.
---

# Vector PDF Ticket & Bingo Card Generator Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Core Principles & A4 Quadrant Geometry

* **Bounded Batch Sizes (`MAX_BATCH_CARDS = 140`):** Production batches are restricted to multiples of 4 between 4 and **140 cards** per `pdf_batches` row (`src/app/api/production/generate/route.ts` and `generateCardBatch` in `src/lib/pdf/local-generator.ts`) so that 140 cards x 6 stubs + 140 cards + 1 batch = **981 rows <= 1,000** Appwrite Pro operations-per-transaction ceiling.
* **Monotonic Sequence Reservation:** Reserve `batchNumber` atomically via `tablesDB.incrementRowColumn` on `itech2027-core.sequence_counters` (`rowId: 'pdf_batch_number'`, `column: 'value'`, `value: 1`) with a 404 lazy-create fallback. Do not use `Operator.increment(1)`.
* **4-Up A4 Sheet Geometry (`src/lib/pdf/a4-geometry.ts`):** Render 4 cards per A4 page (`595.28 x 841.89 pt`, `margin: 0` with `5.0mm` / `14.1732pt` computed margins), arranged in 2x2 quadrants (`283.467 x 406.772 pt` per card), with dashed guillotine cut lines (`CUT_VERTICAL_X = 297.64`, `CUT_HORIZONTAL_Y = 420.945`) and corner crop ticks.
* **Card Internal Structure (`src/lib/pdf/a4-sheet-renderer.ts`):**
  - Header (`42pt`): title, department subtitle, and `#cardSerial` (`B27-B<batch>-<seq>`).
  - Booth Grid (`240pt`): 8 columns x 7 rows (52 booths `CS-01`..`CS-52` via `getBoothCode(row, col)` in `src/lib/pdf/booth-grid.ts`), enclosing a central 2x2 Master QR block (columns 3–4, rows 2–3) containing `CSD`, a `44.5pt` vector QR encoding `MASTER:${cardSerial}`, and `#${cardSerial}`.
  - Demographic Line (`18pt`): `Name` and `Program/Yr/Sec` lines above the horizontal perforation line.
  - Detachable Stubs: 6 vertical columns (`stubWidth = CARD_WIDTH_PT / 6`), each containing a `32x32pt` vector QR (`encodeStubPayload`), `#stubSerial`, `PIN:<8-char>` (`generateStubVerificationCode`), `SLOT <n>`, `awardTitle`, and a `VOTE` watermark.
* **True Vector QRs (Zero Base64 PNG Overhead):** Draw QR modules directly onto the PDFKit canvas via `renderVectorQR` (`src/lib/pdf/vector-qr.ts`) using `doc.rect(...).fill()` at `errorCorrectionLevel: 'M'`, wrapped in `doc.save()` / `doc.restore()`.

---

## 2. Authoritative PDF Module Contracts (`src/lib/pdf/`)

Inspect and reuse these modules directly rather than duplicating geometry or drawing code:

| Module | Key Exports | Responsibility |
|---|---|---|
| `src/lib/pdf/a4-geometry.ts` | `A4_WIDTH_PT`, `A4_HEIGHT_PT`, `CARDS_PER_SHEET`, `CUT_VERTICAL_X`, `CUT_HORIZONTAL_Y`, `getCardQuadrantBounds`, `getCardInternalLayout` | Exact point dimensions and 2x2 quadrant/internal section bounds. |
| `src/lib/pdf/booth-grid.ts` | `getBoothCode(row, column)` | O(1) mapping of the 8x7 grid to `CS-01`..`CS-52` (returns `null` for central 2x2 Master QR cells). |
| `src/lib/pdf/vector-qr.ts` | `renderVectorQR(doc, text, x, y, size)` | Direct PDFKit vector rectangle QR renderer (`errorCorrectionLevel: 'M'`). |
| `src/lib/pdf/a4-sheet-renderer.ts` | `drawSheetGuidelines`, `renderSingleCardQuadrant`, `generateA4BingoPdfBuffer` | Full 4-up A4 sheet buffer generation with optional `boothLogos` (`Record<string, Buffer>`). |
| `src/lib/pdf/local-generator.ts` | `generateCardBatch(params)` | Sequence reservation, booth logo download (`booth-logos`), PDF generation, `bingo-cards-pdf` upload, and atomic TablesDB OCC persistence. |

```typescript
// Canonical invocation pattern for generating an in-memory 4-up A4 PDF buffer
import { generateA4BingoPdfBuffer } from '@/lib/pdf/a4-sheet-renderer';

const { buffer, totalSheets, totalCards } = await generateA4BingoPdfBuffer({
  batchNumber,
  startCardNumber,
  totalCards: requestedCards,
  awardsList,
  secretKey,
  boothLogos, // Optional raw PNG/JPEG buffers downloaded from `booth-logos`
});
```

---

## 3. Persistence, Appwrite Storage & 3-Tier Delivery Fallback

* **Atomic Inventory Persistence (`src/lib/pdf/local-generator.ts`):**
  1. Reserve monotonic `batchNumber` via `tablesDB.incrementRowColumn` on `sequence_counters` (`pdf_batch_number`).
  2. Create a `pdf_batches` row (`status: 'GENERATING'`).
  3. Load raw PNG/JPEG booth logos from `booth-logos` (`downloadBoothLogoFromAppwrite`, 3 MB / 5s guard; UI views separately use WebP previews via `getBoothLogoPreviewUrl`) and render the vector PDF buffer via `generateA4BingoPdfBuffer`.
  4. Upload the PDF to Appwrite Cloud Storage (`uploadBatchPdfToAppwrite`, mandatory outside `NODE_ENV === 'development'`).
  5. Persist `bingo_cards` and `ticket_stubs` via bulk `createRows` (enabled by scalar FK strings) and mark `pdf_batches` as `COMPLETED` inside a single `runTablesDbTransaction` call (marking `FAILED` on rollback/error).
* **Serverless Sync (`functions/generate-bingo-pdf/src/main.js`):**
  - Keep A4 geometry, `getBoothCode`, `MAX_BATCH_CARDS = 140`, QR error correction level `'M'`, `incrementRowColumn` sequence reservation, and `generateStubSignature` / `generateStubVerificationCode` synchronized with `src/lib/pdf/`.
  - **Known parity caveat:** `functions/generate-bingo-pdf/src/main.js` currently renders booth cells without embedding `boothLogos` images (unlike `src/lib/pdf/local-generator.ts`). Keep this distinction explicit when testing or modifying serverless PDF output.
* **Resilient File Download (`src/app/api/production/files/[filename]/route.ts`):**
  1. Enforce `PRODUCTION`/`ADMIN` RBAC and safe-filename path guards.
  2. **Integrity gate:** Verify `batchRecord.status === 'COMPLETED'` and persisted card count equals `batchRecord.totalCards`; otherwise return `409 BATCH_NOT_READY`.
  3. **3-tier delivery:** (1) serve cached local file under `storage/private-pdfs` if present on disk, (2) download from Appwrite Storage (`downloadBatchPdfFromAppwrite`), or (3) deterministically regenerate the exact HMAC vector PDF from `itech2027-core` `pdf_batches` parameters (with best-effort local disk cache write).
  4. **Iframe preview headers:** Override `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy` (`frame-ancestors 'self'`) on the PDF response so the in-app Production PDF preview modal can embed it safely.

---

## 4. Verification
Run `npm run test:pdf` (geometry & 52-booth grid assertions) and `npm run test:e2e:flow` after any PDF geometry, QR rendering, or batch persistence change.
