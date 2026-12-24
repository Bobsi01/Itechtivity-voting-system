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
  buildIdempotencyReceiptRow,
  validateIdempotencyKey,
} from '@/lib/security/idempotency';
import { cleanSerial } from '@/lib/registration/card-serial';
import { RegistrationBindSchema } from '@/lib/registration/demographics';
import { amountDue, sumRefundsBySale } from '@/lib/registration/payment';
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
  stageOperations,
  StubStatus,
  type BingoCardRow,
  type DemographicStatRow,
  type RegistrationTransactionRow,
  type StagedOperation,
  type TablesDbTransactionContext,
  type TicketStubRow,
  readEventConfigRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';
import { buildAuditLogRow, createHumanReadableSummary } from '@/lib/audit/log';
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

// The counter row is created lazily on a buyer type's first sale, so a 404 means "create it".
async function readDemographicStat(
  tx: TablesDbTransactionContext,
  buyerType: string
): Promise<DemographicStatRow | null> {

  try {
    return await tx.tablesDB.getRow<DemographicStatRow>({
      databaseId: tx.databaseId,
      tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
      rowId: buyerType,
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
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
    const normalizedSerials = Array.from(new Set(cardSerials.map(cleanSerial)));
    const amountPaid = amountDue(paymentMethod, normalizedSerials.length);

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

    // Execute atomic transaction: bind purchaser record, activate all cards/stubs, update demographic
    // stats, and persist idempotency log. Independent reads run together and every write is staged
    // in one request, so a sale waits on 6 round trips instead of about 17.
    const result = await runTablesDbTransaction<RegistrationTxOutcome>(async (tx) => {

      const serialChunks = chunkArray(normalizedSerials, 100);
      const [cachedReceipt, eventConfig, demographicStat, cardChunks] = await Promise.all([
        readIdempotencyReceipt(scopedIdempotencyKey, requestFingerprint, RegistrationResponseSchema),
        readEventConfigRow(tx.tablesDB, tx.databaseId),
        readDemographicStat(tx, buyerType),
        Promise.all(serialChunks.map((serialChunk) =>
          listAllRows<BingoCardRow>(CORE_TABLES.BINGO_CARDS, [Query.equal('cardSerial', serialChunk)], tx.databaseId)
        )),
      ]);

      // A matching receipt answers a network retry exactly as the first attempt was answered.
      if (cachedReceipt) {
        return { kind: 'replay', payload: cachedReceipt.body, status: cachedReceipt.status || 200 };
      }

      if (!eventConfig?.isRegistrationOpen) {
        return { kind: 'closed' };
      }

      // 1. Verify all cards exist and are currently unactivated
      const existingCards = cardChunks.flat();
      if (existingCards.length !== normalizedSerials.length) {
        const foundSerials = new Set(existingCards.map((card) => card.cardSerial));
        const missing = normalizedSerials.filter((serial) => !foundSerials.has(serial));
        throw new Error(`MISSING_CARDS: Cards not found: ${missing.join(', ')}`);
      }

      const voided = existingCards.filter((card) => card.status === CardStatus.VOID);
      if (voided.length > 0) {
        throw new Error(
          `VOIDED_CARDS: Voided cards cannot be sold: ${voided.map((card) => card.cardSerial).join(', ')}`
        );
      }

      const alreadyActive = existingCards.filter((card) => card.status !== CardStatus.GENERATED);
      if (alreadyActive.length > 0) {
        // The receipt read above may predate a concurrent identical request's commit; read it again.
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

      const cardIdChunks = chunkArray(existingCards.map((card) => card.$id), 100);
      const stubChunks = await Promise.all(cardIdChunks.map((cardIdChunk) =>
        listAllRows<TicketStubRow>(CORE_TABLES.TICKET_STUBS, [Query.equal('bingoCardId', cardIdChunk)], tx.databaseId)
      ));
      const existingStubs = stubChunks.flat();

      const nonInactiveStubs = existingStubs.filter((stub) => stub.status !== StubStatus.INACTIVE);
      if (nonInactiveStubs.length > 0) {
        throw new Error('CONCURRENCY_CONFLICT: One or more ticket stubs are not in INACTIVE state.');
      }

      const transactionId = ID.unique();
      const activatedAtIso = new Date().toISOString();
      const txPayload: RegistrationResponsePayload = {
        success: true,
        message: 'CARDS_BOUND_AND_ACTIVATED',
        transactionId,
        cardsActivatedCount: existingCards.length,
        stubsActivatedCount: existingStubs.length,
      };

      const receipt = buildIdempotencyReceiptRow({
        scopedKey: scopedIdempotencyKey,
        requestFingerprint,
        responseStatus: 200,
        body: txPayload,
      });
      const auditRow = buildAuditLogRow({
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
          amount: amountPaid,
        }),
        details: {
          transactionId,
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
          amountPaid,
          stubsActivatedCount: existingStubs.length,
        },
        ipAddress: clientIp,
      });

      const demographicOperations: StagedOperation[] = demographicStat
        ? [
            { action: 'increment', tableId: CORE_TABLES.DEMOGRAPHIC_STATS, rowId: buyerType, data: { column: 'transactionCount', value: 1 } },
            { action: 'increment', tableId: CORE_TABLES.DEMOGRAPHIC_STATS, rowId: buyerType, data: { column: 'cardsSold', value: normalizedSerials.length } },
          ]
        : [
            {
              action: 'create',
              tableId: CORE_TABLES.DEMOGRAPHIC_STATS,
              rowId: buyerType,
              data: { buyerType, transactionCount: 1, cardsSold: normalizedSerials.length },
            },
          ];

      // Card activation rows reuse the card ID, so a concurrent bind of any of these cards fails
      // this whole commit instead of activating a card twice.
      await stageOperations(tx, [
        {
          action: 'create',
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
            paymentMethod,
            amountPaid,
          },
        },
        ...chunkArray(existingCards, 100).map((cardChunk): StagedOperation => ({
          action: 'bulkCreate',
          tableId: CORE_TABLES.CARD_ACTIVATIONS,
          data: cardChunk.map((card) => ({ $id: card.$id, bingoCardId: card.$id, transactionId })),
        })),
        ...cardIdChunks.flatMap((cardIdChunk): StagedOperation[] => [
          {
            action: 'bulkUpdate',
            tableId: CORE_TABLES.BINGO_CARDS,
            data: {
              queries: [Query.equal('$id', cardIdChunk)],
              data: { status: CardStatus.ACTIVATED, transactionId, activatedAt: activatedAtIso },
            },
          },
          {
            action: 'bulkUpdate',
            tableId: CORE_TABLES.TICKET_STUBS,
            data: { queries: [Query.equal('bingoCardId', cardIdChunk)], data: { status: StubStatus.ACTIVATED } },
          },
        ]),
        ...demographicOperations,
        { action: 'create', tableId: CORE_TABLES.IDEMPOTENCY_LOGS, rowId: receipt.rowId, data: receipt.data },
        { action: 'create', tableId: CORE_TABLES.AUDIT_LOGS, rowId: auditRow.rowId, data: auditRow.data },
      ]);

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

    // Broadcast sanitized registration event signal to sync concurrent cashier counters in real time.
    // Best-effort, so the desk is not held waiting after the commit.
    void broadcastRegistrationEvent({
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
      rawMessage.startsWith('VOIDED_CARDS:') ||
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
          Query.contains('cardSerialsText', cleanSerial(searchQuery) || searchQuery),
        ])
      );
    }

    const [eventConfig, txList] = await Promise.all([
      readEventConfigRow(tablesDB, databaseId),
      tablesDB.listRows<RegistrationTransactionRow>({
        total: false,
        databaseId,
        tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
        queries: [...baseQueries, Query.limit(20)],
      }),
    ]);

    const refundedCards = txList.rows.length > 0
      ? await listAllRows<BingoCardRow>(CORE_TABLES.BINGO_CARDS, [
          Query.equal('transactionId', txList.rows.map((row) => row.$id)),
          Query.equal('status', CardStatus.VOID),
        ])
      : [];
    const refundsBySale = sumRefundsBySale(refundedCards);

    const transactions = txList.rows.map((row) => ({
      id: row.$id,
      buyerName: row.buyerName,
      buyerType: row.buyerType,
      studentNumber: row.studentNumber,
      program: row.program,
      yearAndSection: row.yearAndSection,
      affiliation: row.affiliation,
      quantityBought: row.quantityBought,
      paymentMethod: row.paymentMethod,
      amountPaid: row.amountPaid,
      amountRefunded: refundsBySale.get(row.$id) ?? 0,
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
