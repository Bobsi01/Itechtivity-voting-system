import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
  readEventConfigRow,
  type AwardRow,
  type BingoCardRow,
  type PdfBatchRow,
  type TicketStubRow,
} from '@/lib/db/tablesdb';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';
import { getAwardsCached } from '@/lib/cache/reference-data';
import { verifyStubPayload } from '@/lib/crypto/stub-tokens';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';

export const dynamic = 'force-dynamic';

const ValidateCardSchema = z.object({
  code: z
    .string({ error: 'Validation code is required' })
    .trim()
    .min(1, 'Validation code or QR string is required')
    .max(500, 'Validation code exceeds maximum length'),
});

const DEFAULT_AWARD_TITLES: Record<number, string> = {
  1: "People's Choice",
  2: "Dream Team",
  3: "Most Aesthetic Booth",
  4: "Best Interactive Demonstration",
  5: "Best Software Product",
  6: "Best Innovation",
};

interface ResolvedQuery {
  rawCode: string;
  cleanSerial: string;
  candidateCardSerial?: string;
  resolvedStubSerial?: string;
}

function resolveValidationQuery(rawInput: string): ResolvedQuery | null {

  const rawCode = rawInput.trim();
  const secretKey = process.env.EVENT_HMAC_SECRET;

  if (secretKey && secretKey.length >= 32) {
    try {
      const verified = verifyStubPayload(rawCode, secretKey);
      if (verified.isValid && verified.data) {
        const stubSerial = verified.data.stubSerial;
        const candidateCardSerial = stubSerial.replace(/-S[1-6]$/i, '');
        return {
          rawCode,
          cleanSerial: stubSerial,
          candidateCardSerial,
          resolvedStubSerial: stubSerial,
        };
      }
    } catch {
      // Invariant: Non-fatal decode error continues with pattern matching
    }
  }

  const manualStubMatch = rawCode.match(
    /^([A-Za-z0-9]+-[A-Za-z0-9]+-[0-9]{4}-S([1-6]))[.:]([A-Za-z0-9_-]+)$/
  );
  // A supplied signature that failed verification must not become a plain serial lookup.
  if (manualStubMatch) return null;

  const cleanSerial = rawCode.replace(/^(#|MASTER:|M-)/i, '').trim().toUpperCase();

  if (/^[A-Z0-9]+-[A-Z0-9]+-[0-9]{4}-S[1-6]$/i.test(cleanSerial)) {
    const candidateCardSerial = cleanSerial.replace(/-S[1-6]$/i, '');
    return {
      rawCode,
      cleanSerial,
      candidateCardSerial,
      resolvedStubSerial: cleanSerial,
    };
  }

  if (!/^[A-Z0-9]+-[A-Z0-9]+-[0-9]{4}$/.test(cleanSerial)) return null;

  return {
    rawCode,
    cleanSerial,
    candidateCardSerial: cleanSerial,
  };
}

export async function POST(request: Request) {

  const clientIp = getClientIp(request);
  const rateLimitKey = `validate:${clientIp}`;
  const rateCheck = rateLimiter.check(rateLimitKey, 30, 60 * 1000);

  if (!rateCheck.allowed) {
    const retryAfter = rateCheck.retryAfterSeconds || 60;
    return NextResponse.json(
      {
        success: false,
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many validation requests. Please retry in ${retryAfter} seconds.`,
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(retryAfter),
        },
      }
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, 2048);
  } catch (error) {
    const status = error instanceof RequestBodyError ? error.status : 400;
    return NextResponse.json(
      status === 413
        ? { success: false, error: 'PAYLOAD_TOO_LARGE', message: 'That code is too long. Check it and try again.' }
        : { success: false, error: 'INVALID_JSON', message: 'Request payload must be valid JSON.' },
      { status }
    );
  }

  const parsed = ValidateCardSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message || 'Invalid validation code.',
      },
      { status: 400 }
    );
  }

  const resolved = resolveValidationQuery(parsed.data.code);
  if (!resolved) {
    return NextResponse.json(
      {
        success: false,
        error: 'INVALID_VALIDATION_CODE',
        message:
          'Invalid serial format or QR code. Enter a card serial like B27-B01-0001 or scan a valid QR code.',
      },
      { status: 400 }
    );
  }
  const { rawCode, cleanSerial, candidateCardSerial, resolvedStubSerial } = resolved;

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  const cardSerialCandidates = Array.from(
    new Set(
      [cleanSerial, rawCode.toUpperCase(), candidateCardSerial].filter(
        (v): v is string => Boolean(v)
      )
    )
  );
  const masterQrCandidates = Array.from(
    new Set(
      [
        rawCode,
        cleanSerial,
        `MASTER:${cleanSerial}`,
        `M-${cleanSerial}`,
        ...(candidateCardSerial
          ? [`MASTER:${candidateCardSerial}`, `M-${candidateCardSerial}`]
          : []),
      ].filter(Boolean)
    )
  );

  const cardLookupQueries = [
    ...cardSerialCandidates.map((val) => Query.equal('cardSerial', val)),
    ...masterQrCandidates.map((val) => Query.equal('masterQrHash', val)),
  ];

  const cardResult = await tablesDB.listRows<BingoCardRow>({
    total: false,
    databaseId,
    tableId: CORE_TABLES.BINGO_CARDS,
    queries: [Query.or(cardLookupQueries), Query.limit(1)],
  });

  let card: BingoCardRow | null = cardResult.rows[0] ?? null;

  if (!card) {
    const stubSerialCandidates = Array.from(
      new Set(
        [cleanSerial, rawCode.toUpperCase(), resolvedStubSerial].filter(
          (v): v is string => Boolean(v)
        )
      )
    );
    const stubQueries = stubSerialCandidates.map((val) => Query.equal('stubSerial', val));
    const stubFilter = stubQueries.length > 1 ? Query.or(stubQueries) : stubQueries[0];

    const stubResult = await tablesDB.listRows<TicketStubRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.TICKET_STUBS,
      queries: [stubFilter, Query.limit(1)],
    });

    const matchedStub = stubResult.rows[0];
    if (matchedStub) {
      try {
        card = await tablesDB.getRow<BingoCardRow>({
          databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          rowId: matchedStub.bingoCardId,
        });
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
    }
  }

  if (!card) {
    return NextResponse.json(
      {
        success: false,
        error: 'CARD_NOT_FOUND',
        message: 'No card found with that code. Check the code on your card, or go to the registration counter.',
      },
      { status: 404 }
    );
  }

  const [config, stubs, awards, pdfBatch] = await Promise.all([
    readEventConfigRow(tablesDB, databaseId),
    listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [
      Query.equal('bingoCardId', card.$id),
      Query.orderAsc('slotNumber'),
    ]),
    getAwardsCached(),
    card.pdfBatchId
      ? tablesDB
          .getRow<PdfBatchRow>({
            databaseId,
            tableId: CORE_TABLES.PDF_BATCHES,
            rowId: card.pdfBatchId,
          })
          .catch((error) => {
            if (isNotFoundError(error)) return null;
            throw error;
          })
      : Promise.resolve(null),
  ]);

  const awardById = new Map(awards.map((a) => [a.$id, a]));
  const awardBySlot = new Map(awards.map((a) => [a.slotNumber, a]));
  const isGenerated = card.status === 'GENERATED';

  const existingStubsMap = new Map(stubs.map((stub) => [stub.slotNumber, stub]));

  const formattedStubs = Array.from({ length: 6 }, (_, index) => {
    const slotNumber = index + 1;
    const existingStub = existingStubsMap.get(slotNumber);
    const resolvedAwardTitle =
      (existingStub?.awardId ? awardById.get(existingStub.awardId)?.title : undefined) ||
      awardBySlot.get(slotNumber)?.title ||
      DEFAULT_AWARD_TITLES[slotNumber] ||
      `Award Slot ${slotNumber}`;

    if (isGenerated) {
      return {
        slotNumber,
        awardTitle: resolvedAwardTitle,
        stubSerial: existingStub?.stubSerial || `${card.cardSerial}-S${slotNumber}`,
        status: 'INACTIVE',
        isRedeemed: false,
        redeemedAt: null,
        votedBooth: null,
      };
    }

    if (!existingStub) {
      return {
        slotNumber,
        awardTitle: awardBySlot.get(slotNumber)?.title || DEFAULT_AWARD_TITLES[slotNumber] || `Award Slot ${slotNumber}`,
        stubSerial: `${card.cardSerial}-S${slotNumber}`,
        status: card.status === 'VOID' ? 'VOID' : 'INACTIVE',
        isRedeemed: false,
        redeemedAt: null,
        votedBooth: null,
      };
    }

    const isRedeemed = existingStub.status === 'REDEEMED';

    return {
      slotNumber,
      awardTitle: resolvedAwardTitle,
      stubSerial: existingStub.stubSerial,
      status: existingStub.status,
      isRedeemed,
      redeemedAt: null,
      votedBooth: null,
    };
  });

  const redeemedCount = formattedStubs.filter((s) => s.status === 'REDEEMED').length;
  const availableCount = formattedStubs.filter((s) => s.status === 'ACTIVATED').length;
  const voidCount = formattedStubs.filter((s) => s.status === 'VOID').length;

  return NextResponse.json({
    success: true,
    // The only event setting the public checker reveals
    isVotingOpen: config?.isVotingOpen ?? false,
    card: {
      cardSerial: card.cardSerial,
      masterQrHash: card.masterQrHash,
      status: card.status,
      activatedAt: card.activatedAt ?? null,
      batchNumber: pdfBatch?.batchNumber ?? null,
    },
    // Plain printed serials prove no authority over attendee or voting details.
    demographics: null,
    stubsSummary: {
      total: 6,
      redeemed: redeemedCount,
      available: availableCount,
      void: voidCount,
    },
    stubs: formattedStubs,
  });
}
