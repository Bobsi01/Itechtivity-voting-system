import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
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
import {
  buildStubClaimOperation,
  CardStatus,
  CORE_TABLES,
  deriveTallyRowId,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  isUniqueViolationError,
  runTablesDbTransaction,
  stageOperations,
  StubStatus,
  type AwardRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type TicketStubRow,
  type TablesDbTransactionContext,
  readEventConfigRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser, getVerifiedSessionClaims } from '@/lib/auth/session';
import { verifyStubPayload, getVerifiedHmacSecret } from '@/lib/crypto/stub-tokens';
import { broadcastVoteEvent } from '@/lib/appwrite/server';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';
import { buildAuditLogRow, createHumanReadableSummary } from '@/lib/audit/log';

const VoteRequestSchema = z.object({
  qrPayload: z.string().min(5).max(512),
  boothId: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_.-]+$/),
});

const VoteResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  voteId: z.string(),
  stubSerial: z.string(),
  awardTitle: z.string(),
  slotNumber: z.number(),
  boothCode: z.string(),
  projectTitle: z.string(),
  totalVotesForAward: z.number(),
  scannedAt: z.string(),
});

type VoteResponsePayload = z.infer<typeof VoteResponseSchema>;

type VoteTransactionOutcome =
  | {
      kind: 'success';
      responsePayload: VoteResponsePayload;
      boothCode: string;
      awardId: string;
      awardTitle: string;
      slotNumber: number;
      totalVotesForAward: number;
    }
  | {
      kind: 'replay';
      body: VoteResponsePayload;
      httpCode: number;
    }
  | {
      kind: 'error';
      errorStatus: string;
      httpCode: number;
      message?: string;
    };

const NOT_ACTIVATED_OUTCOME: VoteTransactionOutcome = {
  kind: 'error',
  errorStatus: 'TICKET_NOT_ACTIVATED',
  message: 'Ticket stub has not been activated at the registration desk.',
  httpCode: 400,
};

const VOIDED_OUTCOME: VoteTransactionOutcome = {
  kind: 'error',
  errorStatus: 'CARD_VOIDED',
  message: 'This card was voided. Send the voter to the registration desk.',
  httpCode: 400,
};

// Missing rows are a normal outcome for these lookups (unknown booth, first vote for a tally),
// so 404 becomes null while every other database error still aborts the transaction.
async function readOptionalRow<T extends TicketStubRow | BingoCardRow | BoothRow | AwardRow | BoothAwardTallyRow>(
  tx: TablesDbTransactionContext,
  tableId: string,
  rowId: string
): Promise<T | null> {

  try {
    return await tx.tablesDB.getRow<T>({ databaseId: tx.databaseId, tableId, rowId });
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

export async function POST(request: Request) {

  // Step 1: Enforce authentication and the role boundary. Only a booth account records votes;
  // an administrator changes them only by voiding or restoring a card.
  const session = await getVerifiedSessionClaims();
  if (!session) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHENTICATED' },
      { status: 401 }
    );
  }

  if (session.role !== 'EXHIBITOR') {
    return NextResponse.json(
      { success: false, error: 'FORBIDDEN_ROLE' },
      { status: 403 }
    );
  }

  // An old session may spend only its own revision's input budget before revalidation.
  const clientIp = getClientIp(request);
  const rateLimitKey = `vote-input:${session.userId}:${session.accountVersion}`;
  const rateCheck = rateLimiter.check(rateLimitKey, 90, 60 * 1000);

  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many scan submissions. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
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

  let scopedIdempotencyKey = '';
  let requestFingerprint = '';
  let parsedStubSerial = '';

  try {
    const body = await readBoundedJson(request);
    const parsed = VoteRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'INVALID_PAYLOAD_FORMAT' },
        { status: 400 }
      );
    }

    const { qrPayload, boothId } = parsed.data;

    // Exhibitors can only submit votes for their assigned booth
    if (session.boothId !== boothId) {
      return NextResponse.json(
        { success: false, error: 'FORBIDDEN_BOOTH_MISMATCH' },
        { status: 403 }
      );
    }

    // Step 2: Cryptographic HMAC token verification in memory BEFORE any database interaction
    const secretKey = getVerifiedHmacSecret();
    const cleanPayload = qrPayload.trim();
    const cryptoCheck = verifyStubPayload(cleanPayload, secretKey);

    if (!cryptoCheck.isValid || !cryptoCheck.data) {
      return NextResponse.json(
        { success: false, error: 'TAMPERED_OR_INVALID_QR_CODE' },
        { status: 400 }
      );
    }

    const { stubSerial, slotNumber } = cryptoCheck.data;
    parsedStubSerial = stubSerial;

    // Both signatures are checked before the account or ticket database is touched.
    // Fresh account state still determines whether these claims retain authorization.
    if (!await getCurrentUser()) {
      return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
    }

    const boothRateCheck = rateLimiter.check(`vote:${boothId}`, 45, 60 * 1000);
    if (!boothRateCheck.allowed) {
      return NextResponse.json({ success: false, error: 'RATE_LIMIT_EXCEEDED' }, {
        status: 429,
        headers: { 'Retry-After': String(boothRateCheck.retryAfterSeconds || 60) },
      });
    }

    // Scope idempotency key to boothId to prevent cross-booth key replay
    scopedIdempotencyKey = rawIdempotencyKey.startsWith(`${boothId}:`)
      ? rawIdempotencyKey
      : buildScopedIdempotencyKey(boothId, rawIdempotencyKey);

    requestFingerprint = fingerprintRequest({ boothId, stubSerial, slotNumber });

    // Step 3: Execute stub redemption, award lookup, vote recording, and idempotency log atomically.
    // Reads that do not depend on each other run together, and every write is staged in one
    // request, so the scan waits on 6 round trips instead of 16.
    const transactionResult = await runTablesDbTransaction<VoteTransactionOutcome>(async (tx) => {

      const [cachedReceipt, eventConfig, stubList, booth] = await Promise.all([
        readIdempotencyReceipt(scopedIdempotencyKey, requestFingerprint, VoteResponseSchema),
        readEventConfigRow(tx.tablesDB, tx.databaseId),
        tx.tablesDB.listRows<TicketStubRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          queries: [Query.equal('stubSerial', stubSerial), Query.limit(1)],
          total: false,
        }),
        readOptionalRow<BoothRow>(tx, CORE_TABLES.BOOTHS, boothId),
      ]);

      // A matching receipt answers a network retry exactly as the first attempt was answered.
      if (cachedReceipt) {
        return { kind: 'replay', body: cachedReceipt.body, httpCode: cachedReceipt.status || 200 };
      }

      if (!eventConfig?.isVotingOpen) {
        return { kind: 'error', errorStatus: 'VOTING_IS_CLOSED', httpCode: 403 };
      }

      const stub = stubList.rows[0];
      if (!stub) {
        return { kind: 'error', errorStatus: 'TICKET_NOT_FOUND', httpCode: 404 };
      }

      if (stub.status === StubStatus.REDEEMED) {
        // The receipt read above ran alongside the stub read and may predate a concurrent
        // identical request's commit; read it again so that retry still gets its 200 replay.
        const lateReceipt = await readIdempotencyReceipt(scopedIdempotencyKey, requestFingerprint, VoteResponseSchema);
        if (lateReceipt) {
          return { kind: 'replay', body: lateReceipt.body, httpCode: lateReceipt.status || 200 };
        }
        return { kind: 'error', errorStatus: 'TICKET_ALREADY_REDEEMED', httpCode: 409 };
      }

      if (stub.status === StubStatus.VOID) {
        return VOIDED_OUTCOME;
      }

      if (stub.status !== StubStatus.ACTIVATED) {
        // An unsold stub and a stub of a voided card need different help, so check the card.
        const parentCard = await readOptionalRow<BingoCardRow>(tx, CORE_TABLES.BINGO_CARDS, stub.bingoCardId);
        return parentCard?.status === CardStatus.VOID ? VOIDED_OUTCOME : NOT_ACTIVATED_OUTCOME;
      }

      const [bingoCard, awardById, tallyForStubAward] = await Promise.all([
        readOptionalRow<BingoCardRow>(tx, CORE_TABLES.BINGO_CARDS, stub.bingoCardId),
        stub.awardId ? readOptionalRow<AwardRow>(tx, CORE_TABLES.AWARDS, stub.awardId) : Promise.resolve(null),
        stub.awardId
          ? readOptionalRow<BoothAwardTallyRow>(tx, CORE_TABLES.BOOTH_AWARD_TALLIES, deriveTallyRowId(boothId, stub.awardId))
          : Promise.resolve(null),
      ]);

      if (bingoCard?.status === CardStatus.VOID) {
        return VOIDED_OUTCOME;
      }

      if (!bingoCard || bingoCard.status !== CardStatus.ACTIVATED) {
        return NOT_ACTIVATED_OUTCOME;
      }

      if (stub.slotNumber !== slotNumber) {
        return { kind: 'error', errorStatus: 'AWARD_SLOT_MISMATCH', httpCode: 400 };
      }

      if (!booth) {
        return { kind: 'error', errorStatus: 'BOOTH_NOT_FOUND', httpCode: 404 };
      }

      // Stubs printed before awards were assigned resolve their award by slot; this costs one
      // extra round trip and only happens for those older stubs.
      let award = awardById;
      let existingTally = tallyForStubAward;
      if (!award) {
        const awardList = await tx.tablesDB.listRows<AwardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.AWARDS,
          queries: [Query.equal('slotNumber', stub.slotNumber || slotNumber), Query.limit(1)],
          total: false,
        });
        award = awardList.rows[0] ?? null;
        existingTally = award
          ? await readOptionalRow<BoothAwardTallyRow>(tx, CORE_TABLES.BOOTH_AWARD_TALLIES, deriveTallyRowId(boothId, award.$id))
          : null;
      }

      if (!award || !award.isActive) {
        return { kind: 'error', errorStatus: 'AWARD_SLOT_NOT_CONFIGURED', httpCode: 400 };
      }

      const tallyRowId = deriveTallyRowId(boothId, award.$id);
      const totalVotesForAward = (existingTally?.voteCount ?? 0) + 1;
      const scannedAt = new Date().toISOString();
      const responsePayload: VoteResponsePayload = {
        success: true,
        message: 'VOTE_ACCEPTED',
        voteId: stub.$id,
        stubSerial,
        awardTitle: award.title,
        slotNumber: award.slotNumber,
        boothCode: booth.code,
        projectTitle: booth.projectTitle,
        totalVotesForAward,
        scannedAt,
      };

      const receipt = buildIdempotencyReceiptRow({
        scopedKey: scopedIdempotencyKey,
        requestFingerprint,
        responseStatus: 200,
        body: responsePayload,
      });
      const auditRow = buildAuditLogRow({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: 'VOTE_CAST',
        resource: 'VOTING',
        summary: createHumanReadableSummary('VOTE_CAST', {
          boothCode: booth.code,
          projectTitle: booth.projectTitle,
          stubSerial,
          awardTitle: award.title,
          slotNumber: award.slotNumber,
        }),
        details: {
          voteId: stub.$id,
          ticketStubId: stub.$id,
          stubSerial,
          boothId,
          boothCode: booth.code,
          awardId: award.$id,
          awardTitle: award.title,
          slotNumber: award.slotNumber,
          totalVotesForAward,
        },
        ipAddress: clientIp,
      });

      // The vote row ID is the stub ID and the receipt ID is derived from the key, so a racing
      // duplicate scan or retry fails this whole commit rather than recording a second vote.
      await stageOperations(tx, [
        // Stops a void that read this stub at the same time from committing as well.
        buildStubClaimOperation(stub),
        { action: 'update', tableId: CORE_TABLES.TICKET_STUBS, rowId: stub.$id, data: { status: StubStatus.REDEEMED } },
        {
          action: 'create',
          tableId: CORE_TABLES.VOTES,
          rowId: stub.$id,
          data: {
            ticketStubId: stub.$id,
            boothId,
            awardId: award.$id,
            scannedByUserId: session.userId,
            stubSerial,
            cardSerial: bingoCard.cardSerial,
            awardTitle: award.title,
            scannedAt,
          },
        },
        existingTally
          ? { action: 'increment', tableId: CORE_TABLES.BOOTH_AWARD_TALLIES, rowId: tallyRowId, data: { column: 'voteCount', value: 1 } }
          : { action: 'create', tableId: CORE_TABLES.BOOTH_AWARD_TALLIES, rowId: tallyRowId, data: { boothId, awardId: award.$id, voteCount: 1 } },
        { action: 'create', tableId: CORE_TABLES.IDEMPOTENCY_LOGS, rowId: receipt.rowId, data: receipt.data },
        { action: 'create', tableId: CORE_TABLES.AUDIT_LOGS, rowId: auditRow.rowId, data: auditRow.data },
      ]);

      return {
        kind: 'success',
        responsePayload,
        boothCode: booth.code,
        awardId: award.$id,
        awardTitle: award.title,
        slotNumber: award.slotNumber,
        totalVotesForAward,
      };
    });

    if (transactionResult.kind === 'replay') {
      return NextResponse.json(transactionResult.body, { status: transactionResult.httpCode });
    }

    if (transactionResult.kind === 'error') {
      const errorPayload: { success: false; error: string; message?: string } = {
        success: false,
        error: transactionResult.errorStatus,
      };

      if (transactionResult.message) {
        errorPayload.message = transactionResult.message;
      }

      return NextResponse.json(errorPayload, { status: transactionResult.httpCode });
    }

    const { responsePayload, boothCode, awardId, awardTitle, slotNumber: resolvedSlot, totalVotesForAward } = transactionResult;

    // No separate audit broadcast: the audit trail already refreshes on the vote event below,
    // and a second public row per vote doubled the Realtime fan-out at peak.
    // Step 4: Dispatch live WebSocket event to Appwrite Realtime
    // Broadcasts are best-effort and must not hold the scanner waiting after the commit.
    void broadcastVoteEvent({
      boothId,
      boothCode,
      awardId,
      awardTitle,
      slotNumber: resolvedSlot,
      totalVotesForAward,
      timestamp: responsePayload.scannedAt,
    });


    return NextResponse.json(responsePayload, { status: 200 });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (error instanceof IdempotencyConflictError) {
      return NextResponse.json({ success: false, error: 'IDEMPOTENCY_KEY_CONFLICT' }, { status: 409 });
    }

    if (isIdempotencyDuplicateCommitError(error) || isUniqueViolationError(error)) {
      if (scopedIdempotencyKey && requestFingerprint) {
        try {
          const recovered = await resolveIdempotencyConflict(
            scopedIdempotencyKey,
            requestFingerprint,
            VoteResponseSchema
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

      if (parsedStubSerial) {
        try {
          const tablesDB = getTablesDB();
          const stubList = await tablesDB.listRows<TicketStubRow>({
            total: false,
            databaseId: getCoreDatabaseId(),
            tableId: CORE_TABLES.TICKET_STUBS,
            queries: [Query.equal('stubSerial', parsedStubSerial), Query.limit(1)],
          });
          if (stubList.rows[0]?.status === StubStatus.REDEEMED) {
            return NextResponse.json({ success: false, error: 'TICKET_ALREADY_REDEEMED' }, { status: 409 });
          }
        } catch (lookupError) {
          console.error('Vote conflict stub lookup failed:', lookupError);
        }
      }

      return NextResponse.json({ success: false, error: 'TICKET_ALREADY_REDEEMED' }, { status: 409 });
    }

    console.error('Vote processing error:', error);
    return NextResponse.json(
      { success: false, error: 'VOTE_PROCESSING_ERROR' },
      { status: 500 }
    );
  }
}
