import { NextResponse } from 'next/server';
import { ID, Query } from 'node-appwrite';
import { z } from 'zod';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import {
  buildScopedIdempotencyKey,
  fingerprintRequest,
  IdempotencyConflictError,
  isIdempotencyDuplicateCommitError,
  readIdempotencyReceipt,
  resolveIdempotencyConflict,
  stageIdempotencyReceipt,
  validateIdempotencyKey,
} from '@/lib/security/idempotency';
import { RegistrationBindSchema } from '@/lib/registration/demographics';
import {
  CardStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  isTransactionConflictError,
  isUniqueViolationError,
  listAllRows,
  runTablesDbTransaction,
  StubStatus,
  type BingoCardRow,
  type CardActivationRow,
  type DemographicStatRow,
  type EventConfigRow,
  type RegistrationTransactionRow,
  type TicketStubRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';
import { createHumanReadableSummary, recordAuditLog } from '@/lib/audit/log';
import { broadcastRegistrationEvent, broadcastAuditEvent } from '@/lib/appwrite/server';

const RegistrationResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  transactionId: z.string(),
  cardsActivatedCount: z.number(),
  stubsActivatedCount: z.number(),
});

type RegistrationResponsePayload = z.infer<typeof RegistrationResponseSchema>;

type RegistrationTxOutcome =
  | { kind: 'closed' }
  | { kind: 'replay'; payload: RegistrationResponsePayload; status: number }
  | { kind: 'success'; payload: RegistrationResponsePayload };

function chunkArray<T>(items: T[], chunkSize: number): T[][] {

  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

async function readEventConfig(
  tablesDB: ReturnType<typeof getTablesDB>,
  databaseId: string
): Promise<EventConfigRow | null> {

  try {
    return await tablesDB.getRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: 'singleton',
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }

    const list = await tablesDB.listRows<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      queries: [Query.limit(1)],
    });

    return list.rows[0] ?? null;
  }
}

export async function POST(request: Request) {

  // Enforce Registration or Admin authorization
  const session = await getCurrentUser();
  if (!session || (session.role !== 'REGISTRATION' && session.role !== 'ADMIN')) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED_REGISTRATION_ACTION' },
      { status: 403 }
    );
  }

  // Rate limit registration binds to 30 requests per minute per clerk or client IP
  const clientIp = getClientIp(request);
  const rateLimitKey = `reg:${session.userId || clientIp}`;
  const rateCheck = rateLimiter.check(rateLimitKey, 30, 60 * 1000);

  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many registration requests. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rateCheck.retryAfterSeconds || 60) },
      }
    );
  }

  // Enforce mandatory and bounded Idempotency-Key header for network retry safety
  const rawIdempotencyKey = validateIdempotencyKey(request.headers.get('idempotency-key'));
  if (!rawIdempotencyKey) {
    return NextResponse.json(
      { success: false, error: 'MISSING_IDEMPOTENCY_KEY' },
      { status: 400 }
    );
  }

  const scopedIdempotencyKey = buildScopedIdempotencyKey(`reg:${session.userId}`, rawIdempotencyKey);
  let requestFingerprint = '';

  try {
    const body = await readBoundedJson(request);
    const parsed = RegistrationBindSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const {
      buyerType,
      paymentMethod,
      buyerName,
      studentNumber,
      program,
      yearAndSection,
      affiliation,
      contactInfo,
      cardSerials,
    } = parsed.data;

    // Normalize serial numbers (strips whitespace, #, MASTER:, or M- prefixes) and deduplicate
    const normalizedSerials = Array.from(
      new Set(
        cardSerials.map((serial) =>
          serial
            .trim()
            .toUpperCase()
            .replace(/^(#|MASTER:|M-)/i, '')
            .trim()
        )
      )
    );

    requestFingerprint = fingerprintRequest({
      buyerType,
      buyerName,
      paymentMethod,
      studentNumber: studentNumber || null,
      program: program || null,
      yearAndSection: yearAndSection || null,
      affiliation: affiliation || null,
      contactInfo: contactInfo || null,
      cardSerials: [...normalizedSerials].sort(),
    });

    const cachedReceipt = await readIdempotencyReceipt(
      scopedIdempotencyKey,
      requestFingerprint,
      RegistrationResponseSchema
    );
    if (cachedReceipt) {
      return NextResponse.json(cachedReceipt.body, {
        status: cachedReceipt.status || 200,
      });
    }

    // Execute atomic transaction: bind purchaser record, activate all cards/stubs, update demographic stats, and persist idempotency log
    const result = await runTablesDbTransaction<RegistrationTxOutcome>(async (tx) => {

      const eventConfig = await readEventConfig(tx.tablesDB, tx.databaseId);
      if (!eventConfig?.isRegistrationOpen) {
        return { kind: 'closed' };
      }

      // 1. Verify all cards exist and are currently unactivated
      const serialChunks = chunkArray(normalizedSerials, 100);
      const existingCards: BingoCardRow[] = [];
      for (const serialChunk of serialChunks) {
        const chunkCards = await listAllRows<BingoCardRow>(
          CORE_TABLES.BINGO_CARDS,
          [Query.equal('cardSerial', serialChunk)],
          tx.databaseId
        );
        existingCards.push(...chunkCards);
      }

      if (existingCards.length !== normalizedSerials.length) {
        const foundSerials = new Set(existingCards.map((card) => card.cardSerial));
        const missing = normalizedSerials.filter((serial) => !foundSerials.has(serial));
        throw new Error(`MISSING_CARDS: Cards not found: ${missing.join(', ')}`);
      }

      const alreadyActive = existingCards.filter((card) => card.status !== CardStatus.GENERATED);
      if (alreadyActive.length > 0) {
        const replayReceipt = await readIdempotencyReceipt(
          scopedIdempotencyKey,
          requestFingerprint,
          RegistrationResponseSchema
        );
        if (replayReceipt) {
          return {
            kind: 'replay',
            payload: replayReceipt.body,
            status: replayReceipt.status || 200,
          };
        }
        throw new Error(
          `ALREADY_ACTIVE: Cards already bound: ${alreadyActive.map((card) => card.cardSerial).join(', ')}`
        );
      }

      const cardIds = existingCards.map((card) => card.$id);
      const cardIdChunks = chunkArray(cardIds, 100);
      const existingStubs: TicketStubRow[] = [];
      for (const cardIdChunk of cardIdChunks) {
        const chunkStubs = await listAllRows<TicketStubRow>(
          CORE_TABLES.TICKET_STUBS,
          [Query.equal('bingoCardId', cardIdChunk)],
          tx.databaseId
        );
        existingStubs.push(...chunkStubs);
      }

      const nonInactiveStubs = existingStubs.filter((stub) => stub.status !== StubStatus.INACTIVE);
      if (nonInactiveStubs.length > 0) {
        throw new Error('CONCURRENCY_CONFLICT: One or more ticket stubs are not in INACTIVE state.');
      }

      const transactionId = ID.unique();
      const activatedAtIso = new Date().toISOString();

      // 2. Stage demographic registration record with denormalized card serials
      await tx.tablesDB.createRow<RegistrationTransactionRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
        rowId: transactionId,
        data: {
          processedByUserId: session.userId,
          buyerType,
          buyerName,
          studentNumber: studentNumber || null,
          program: program || null,
          yearAndSection: yearAndSection || null,
          affiliation: affiliation || null,
          contactInfo: contactInfo || null,
          quantityBought: normalizedSerials.length,
          cardSerialsText: normalizedSerials.join(', '),
        },
        transactionId: tx.transactionId,
      });

      // 3. Stage atomic single-bind lock rows ($id = card.$id) and transition cards/stubs to ACTIVATED
      for (const cardChunk of chunkArray(existingCards, 100)) {
        await tx.tablesDB.createRows<CardActivationRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.CARD_ACTIVATIONS,
          rows: cardChunk.map((card) => ({
            $id: card.$id,
            bingoCardId: card.$id,
            transactionId,
          })),
          transactionId: tx.transactionId,
        });
      }

      for (const cardIdChunk of cardIdChunks) {
        await tx.tablesDB.updateRows<BingoCardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          data: {
            status: CardStatus.ACTIVATED,
            transactionId,
            activatedAt: activatedAtIso,
          },
          queries: [Query.equal('$id', cardIdChunk)],
          transactionId: tx.transactionId,
        });

        await tx.tablesDB.updateRows<TicketStubRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          data: {
            status: StubStatus.ACTIVATED,
          },
          queries: [Query.equal('bingoCardId', cardIdChunk)],
          transactionId: tx.transactionId,
        });
      }

      // 4. Increment demographic_stats counters (create row lazily if missing)
      let demographicStatExists = false;
      try {
        await tx.tablesDB.getRow<DemographicStatRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
          rowId: buyerType,
        });
        demographicStatExists = true;
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }

      if (demographicStatExists) {
        await tx.tablesDB.incrementRowColumn<DemographicStatRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
          rowId: buyerType,
          column: 'transactionCount',
          value: 1,
          transactionId: tx.transactionId,
        });

        await tx.tablesDB.incrementRowColumn<DemographicStatRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
          rowId: buyerType,
          column: 'cardsSold',
          value: normalizedSerials.length,
          transactionId: tx.transactionId,
        });
      } else {
        await tx.tablesDB.createRow<DemographicStatRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
          rowId: buyerType,
          data: {
            buyerType,
            transactionCount: 1,
            cardsSold: normalizedSerials.length,
          },
          transactionId: tx.transactionId,
        });
      }

      const txPayload: RegistrationResponsePayload = {
        success: true,
        message: 'CARDS_BOUND_AND_ACTIVATED',
        transactionId,
        cardsActivatedCount: existingCards.length,
        stubsActivatedCount: existingStubs.length,
      };

      // 5. Persist idempotency log and audit log atomically inside the same transaction
      await stageIdempotencyReceipt(tx, {
        scopedKey: scopedIdempotencyKey,
        requestFingerprint,
        responseStatus: 200,
        body: txPayload,
      });

      await recordAuditLog({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: 'REGISTRATION_BIND',
        resource: 'REGISTRATION',
        summary: createHumanReadableSummary('REGISTRATION_BIND', {
          actorName: session.fullName,
          actorRole: session.role,
          buyerName,
          studentNumber: studentNumber || null,
          programSection: [program, yearAndSection].filter(Boolean).join(' ') || null,
          cardCount: normalizedSerials.length,
          serials: normalizedSerials,
          paymentMethod,
          amount: paymentMethod === 'COMPLIMENTARY' ? 0 : normalizedSerials.length * 50,
        }),
        details: {
          transactionId: txPayload.transactionId,
          buyerType,
          buyerName,
          studentNumber,
          program,
          yearAndSection,
          affiliation,
          contactInfo,
          quantity: normalizedSerials.length,
          serials: normalizedSerials,
          paymentMethod,
          amountPaid: paymentMethod === 'COMPLIMENTARY' ? 0 : normalizedSerials.length * 50,
          stubsActivatedCount: txPayload.stubsActivatedCount,
        },
        ipAddress: clientIp,
        transactionId: tx.transactionId,
      });

      return { kind: 'success', payload: txPayload };
    });

    if (result.kind === 'closed') {
      return NextResponse.json({ success: false, error: 'REGISTRATION_CLOSED' }, { status: 403 });
    }
    if (result.kind === 'replay') {
      return NextResponse.json(result.payload, { status: result.status });
    }

    const responsePayload = result.payload;

    void broadcastAuditEvent({
      eventType: 'AUDIT_EVENT',
      action: 'REGISTRATION_BIND',
      resource: 'REGISTRATION',
      timestamp: new Date().toISOString(),
    });

    // Broadcast sanitized registration event signal to sync concurrent cashier counters in real time
    await broadcastRegistrationEvent({
      eventType: 'REGISTRATION_EVENT',
      transactionId: responsePayload.transactionId,
      quantity: responsePayload.cardsActivatedCount,
      timestamp: new Date().toISOString(),
      processedByRole: session.role as 'REGISTRATION' | 'ADMIN',
    });

    return NextResponse.json(responsePayload);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (error instanceof IdempotencyConflictError) {
      return NextResponse.json({ success: false, error: 'IDEMPOTENCY_KEY_CONFLICT' }, { status: 409 });
    }
    if (isIdempotencyDuplicateCommitError(error) && requestFingerprint) {
      try {
        const recovered = await resolveIdempotencyConflict(
          scopedIdempotencyKey,
          requestFingerprint,
          RegistrationResponseSchema
        );
        if (recovered) {
          return NextResponse.json(recovered.body, { status: recovered.status || 200 });
        }
      } catch (conflictError) {
        if (conflictError instanceof IdempotencyConflictError) {
          return NextResponse.json({ success: false, error: 'IDEMPOTENCY_KEY_CONFLICT' }, { status: 409 });
        }
        throw conflictError;
      }
    }

    if (isUniqueViolationError(error) || isTransactionConflictError(error)) {
      return NextResponse.json(
        {
          success: false,
          error: 'CONCURRENCY_CONFLICT: One or more cards were already bound by a concurrent request.',
        },
        { status: 400 }
      );
    }

    const rawMessage = error instanceof Error ? error.message : '';
    console.error('Registration bind transaction error:', error);

    // SEC-11: Sanitize errors to prevent leaking internal database stack traces or query state
    if (
      rawMessage.startsWith('MISSING_CARDS:') ||
      rawMessage.startsWith('ALREADY_ACTIVE:') ||
      rawMessage.startsWith('CONCURRENCY_CONFLICT:')
    ) {
      return NextResponse.json(
        { success: false, error: rawMessage },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { success: false, error: 'REGISTRATION_TRANSACTION_FAILED' },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session || (session.role !== 'REGISTRATION' && session.role !== 'ADMIN')) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED_REGISTRATION_ACTION' },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const searchQuery = searchParams.get('q')?.trim().slice(0, 100);

  try {
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    // SEC-01: Enforce strict role boundary scoping for REGISTRATION clerks regardless of query parameters
    const baseQueries: string[] = [Query.orderDesc('$createdAt')];
    if (session.role === 'REGISTRATION') {
      baseQueries.push(Query.equal('processedByUserId', session.userId));
    }

    if (searchQuery && searchQuery.length >= 2) {
      baseQueries.push(
        Query.or([
          Query.contains('buyerName', searchQuery),
          Query.contains('studentNumber', searchQuery),
          Query.contains('cardSerialsText', searchQuery.toUpperCase()),
        ])
      );
    }

    const [eventConfig, txList] = await Promise.all([
      readEventConfig(tablesDB, databaseId),
      tablesDB.listRows<RegistrationTransactionRow>({
        databaseId,
        tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
        queries: [...baseQueries, Query.limit(20)],
      }),
    ]);

    const transactions = txList.rows.map((row) => ({
      id: row.$id,
      buyerName: row.buyerName,
      buyerType: row.buyerType,
      studentNumber: row.studentNumber,
      program: row.program,
      yearAndSection: row.yearAndSection,
      affiliation: row.affiliation,
      quantityBought: row.quantityBought,
      createdAt: row.$createdAt,
      cards: (row.cardSerialsText ?? '')
        .split(',')
        .map((serial) => serial.trim())
        .filter((serial) => serial.length > 0)
        .map((cardSerial) => ({ cardSerial })),
    }));

    const isRegistrationOpen = eventConfig?.isRegistrationOpen ?? true;

    return NextResponse.json({
      success: true,
      isRegistrationOpen,
      transactions,
    });
  } catch (error) {
    console.error('Failed to fetch transactions:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_FETCH_TRANSACTIONS' },
      { status: 500 }
    );
  }
}
