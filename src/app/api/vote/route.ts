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
  stageIdempotencyReceipt,
  validateIdempotencyKey,
} from '@/lib/security/idempotency';
import {
  CORE_TABLES,
  deriveTallyRowId,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  isUniqueViolationError,
  runTablesDbTransaction,
  StubStatus,
  type AwardRow,
  type BingoCardRow,
  type BoothAwardTallyRow,
  type BoothRow,
  type EventConfigRow,
  type TicketStubRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser, getVerifiedSessionClaims } from '@/lib/auth/session';
import { verifyStubPayload, getVerifiedHmacSecret } from '@/lib/crypto/stub-tokens';
import { broadcastVoteEvent, triggerLeaderboardSnapshot, broadcastAuditEvent } from '@/lib/appwrite/server';
import { rateLimiter, getClientIp } from '@/lib/security/rate-limiter';
import { createHumanReadableSummary, recordAuditLog } from '@/lib/audit/log';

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

async function readEventConfigInTx(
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

  // Step 1: Enforce authentication and strict role boundary (EXHIBITOR or ADMIN only)
  const session = await getVerifiedSessionClaims();
  if (!session) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHENTICATED' },
      { status: 401 }
    );
  }

  if (session.role !== 'EXHIBITOR' && session.role !== 'ADMIN') {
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
    if (session.role === 'EXHIBITOR' && session.boothId !== boothId) {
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

    const boothRateCheck = rateLimiter.check(`vote:${session.boothId || clientIp}`, 45, 60 * 1000);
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

    const cachedReceipt = await readIdempotencyReceipt(
      scopedIdempotencyKey,
      requestFingerprint,
      VoteResponseSchema
    );
    if (cachedReceipt) {
      return NextResponse.json(cachedReceipt.body, {
        status: cachedReceipt.status || 200,
      });
    }

    // Step 3: Execute stub redemption, award lookup, vote recording, and idempotency log atomically
    const transactionResult = await runTablesDbTransaction<VoteTransactionOutcome>(async (tx) => {

      const eventConfig = await readEventConfigInTx(tx.tablesDB, tx.databaseId);
      if (!eventConfig?.isVotingOpen) {
        return { kind: 'error', errorStatus: 'VOTING_IS_CLOSED', httpCode: 403 };
      }

      const stubList = await tx.tablesDB.listRows<TicketStubRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        queries: [Query.equal('stubSerial', stubSerial), Query.limit(1)],
      });
      const stub = stubList.rows[0];

      if (!stub) {
        return { kind: 'error', errorStatus: 'TICKET_NOT_FOUND', httpCode: 404 };
      }

      if (stub.status === StubStatus.REDEEMED) {
        const replayReceipt = await readIdempotencyReceipt(
          scopedIdempotencyKey,
          requestFingerprint,
          VoteResponseSchema
        );
        if (replayReceipt) {
          return {
            kind: 'replay',
            body: replayReceipt.body,
            httpCode: replayReceipt.status || 200,
          };
        }
        return { kind: 'error', errorStatus: 'TICKET_ALREADY_REDEEMED', httpCode: 409 };
      }

      if (stub.status !== StubStatus.ACTIVATED) {
        return {
          kind: 'error',
          errorStatus: 'TICKET_NOT_ACTIVATED',
          message: 'Ticket stub has not been activated at the registration desk.',
          httpCode: 400,
        };
      }

      let bingoCard: BingoCardRow;
      try {
        bingoCard = await tx.tablesDB.getRow<BingoCardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          rowId: stub.bingoCardId,
        });
      } catch (error) {
        if (isNotFoundError(error)) {
          return {
            kind: 'error',
            errorStatus: 'TICKET_NOT_ACTIVATED',
            message: 'Ticket stub has not been activated at the registration desk.',
            httpCode: 400,
          };
        }
        throw error;
      }

      if (bingoCard.status !== 'ACTIVATED') {
        return {
          kind: 'error',
          errorStatus: 'TICKET_NOT_ACTIVATED',
          message: 'Ticket stub has not been activated at the registration desk.',
          httpCode: 400,
        };
      }

      if (stub.slotNumber !== slotNumber) {
        return { kind: 'error', errorStatus: 'AWARD_SLOT_MISMATCH', httpCode: 400 };
      }

      let booth: BoothRow;
      try {
        booth = await tx.tablesDB.getRow<BoothRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTHS,
          rowId: boothId,
        });
      } catch (error) {
        if (isNotFoundError(error)) {
          return { kind: 'error', errorStatus: 'BOOTH_NOT_FOUND', httpCode: 404 };
        }
        throw error;
      }

      let award: AwardRow | undefined;
      if (stub.awardId) {
        try {
          award = await tx.tablesDB.getRow<AwardRow>({
            databaseId: tx.databaseId,
            tableId: CORE_TABLES.AWARDS,
            rowId: stub.awardId,
          });
        } catch (error) {
          if (!isNotFoundError(error)) {
            throw error;
          }
        }
      }

      if (!award) {
        const awardList = await tx.tablesDB.listRows<AwardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.AWARDS,
          queries: [Query.equal('slotNumber', stub.slotNumber || slotNumber), Query.limit(1)],
        });
        award = awardList.rows[0];
      }

      if (!award || !award.isActive) {
        return { kind: 'error', errorStatus: 'AWARD_SLOT_NOT_CONFIGURED', httpCode: 400 };
      }

      const tallyRowId = deriveTallyRowId(boothId, award.$id);
      let totalVotesForAward = 1;
      let tallyExists = false;

      try {
        const existingTally = await tx.tablesDB.getRow<BoothAwardTallyRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTH_AWARD_TALLIES,
          rowId: tallyRowId,
        });
        tallyExists = true;
        totalVotesForAward = (existingTally.voteCount ?? 0) + 1;
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }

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

      // Stage atomic state transition, deterministic vote creation, tally update, idempotency, and audit log
      await tx.tablesDB.updateRow<TicketStubRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        rowId: stub.$id,
        data: { status: StubStatus.REDEEMED },
        transactionId: tx.transactionId,
      });

      await tx.tablesDB.createRow<VoteRow>({
        databaseId: tx.databaseId,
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
        transactionId: tx.transactionId,
      });

      if (tallyExists) {
        await tx.tablesDB.incrementRowColumn<BoothAwardTallyRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTH_AWARD_TALLIES,
          rowId: tallyRowId,
          column: 'voteCount',
          value: 1,
          transactionId: tx.transactionId,
        });
      } else {
        await tx.tablesDB.createRow<BoothAwardTallyRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BOOTH_AWARD_TALLIES,
          rowId: tallyRowId,
          data: {
            boothId,
            awardId: award.$id,
            voteCount: 1,
          },
          transactionId: tx.transactionId,
        });
      }

      await stageIdempotencyReceipt(tx, {
        scopedKey: scopedIdempotencyKey,
        requestFingerprint,
        responseStatus: 200,
        body: responsePayload,
      });

      await recordAuditLog({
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
        transactionId: tx.transactionId,
      });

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

    void broadcastAuditEvent({
      eventType: 'AUDIT_EVENT',
      action: 'VOTE_CAST',
      resource: 'VOTING',
      timestamp: responsePayload.scannedAt,
    });

    // Step 4: Dispatch live WebSocket event to Appwrite Realtime and refresh leaderboard snapshot
    await broadcastVoteEvent({
      boothId,
      boothCode,
      awardId,
      awardTitle,
      slotNumber: resolvedSlot,
      totalVotesForAward,
      timestamp: responsePayload.scannedAt,
    });

    void triggerLeaderboardSnapshot();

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
