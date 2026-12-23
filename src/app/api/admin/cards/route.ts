import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import {
  CardStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  listAllRows,
  runTablesDbTransaction,
  StubStatus,
  type AwardRow,
  type BingoCardRow,
  type BoothRow,
  type PdfBatchRow,
  type RegistrationTransactionRow,
  type TicketStubRow,
  type UserRow,
  type VoteRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { broadcastAuditEvent } from '@/lib/appwrite/server';
import { getClientIp } from '@/lib/security/rate-limiter';

const UpdateCardStatusSchema = z.object({
  cardId: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_.-]+$/),
  action: z.enum(['VOID', 'RESTORE']),
});

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawSerial = searchParams.get('serial')?.trim() || '';

    const normalizedSerial = rawSerial
      .replace(/^(#|MASTER:|M-)/i, '')
      .trim()
      .toUpperCase();

    if (!normalizedSerial) {
      return NextResponse.json(
        { success: false, error: 'MISSING_CARD_SERIAL' },
        { status: 400 }
      );
    }

    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    const cardList = await tablesDB.listRows<BingoCardRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.BINGO_CARDS,
      queries: [
        Query.or([
          Query.equal('cardSerial', normalizedSerial),
          Query.equal('masterQrHash', `MASTER:${normalizedSerial}`),
          Query.equal('masterQrHash', `M-${normalizedSerial}`),
        ]),
        Query.limit(1),
      ],
    });

    const card = cardList.rows[0];
    if (!card) {
      return NextResponse.json(
        { success: false, error: 'CARD_NOT_FOUND' },
        { status: 404 }
      );
    }

    const [transactionRow, pdfBatchRow, stubRows, awardsList] = await Promise.all([
      card.transactionId
        ? tablesDB
            .getRow<RegistrationTransactionRow>({
              databaseId,
              tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS,
              rowId: card.transactionId,
            })
            .catch((err: unknown) => (isNotFoundError(err) ? null : Promise.reject(err)))
        : Promise.resolve(null),
      card.pdfBatchId
        ? tablesDB
            .getRow<PdfBatchRow>({
              databaseId,
              tableId: CORE_TABLES.PDF_BATCHES,
              rowId: card.pdfBatchId,
            })
            .catch((err: unknown) => (isNotFoundError(err) ? null : Promise.reject(err)))
        : Promise.resolve(null),
      listAllRows<TicketStubRow>(
        CORE_TABLES.TICKET_STUBS,
        [Query.equal('bingoCardId', card.$id), Query.orderAsc('slotNumber')],
        databaseId
      ),
      listAllRows<AwardRow>(
        CORE_TABLES.AWARDS,
        [Query.orderAsc('slotNumber')],
        databaseId
      ),
    ]);

    const processedByUser = transactionRow?.processedByUserId
      ? await tablesDB
          .getRow<UserRow>({
            databaseId,
            tableId: CORE_TABLES.USERS,
            rowId: transactionRow.processedByUserId,
          })
          .catch((err: unknown) => (isNotFoundError(err) ? null : Promise.reject(err)))
      : null;

    const stubIds = stubRows.map((stub) => stub.$id);
    const votes = stubIds.length > 0
      ? await listAllRows<VoteRow>(
          CORE_TABLES.VOTES,
          [Query.equal('ticketStubId', stubIds)],
          databaseId
        )
      : [];

    const uniqueBoothIds = Array.from(new Set(votes.map((vote) => vote.boothId)));
    const uniqueScannerIds = Array.from(new Set(votes.map((vote) => vote.scannedByUserId)));

    const [booths, scanners] = await Promise.all([
      uniqueBoothIds.length > 0
        ? listAllRows<BoothRow>(
            CORE_TABLES.BOOTHS,
            [Query.equal('$id', uniqueBoothIds)],
            databaseId
          )
        : Promise.resolve([]),
      uniqueScannerIds.length > 0
        ? listAllRows<UserRow>(
            CORE_TABLES.USERS,
            [Query.equal('$id', uniqueScannerIds)],
            databaseId
          )
        : Promise.resolve([]),
    ]);

    const awardById = new Map<string, AwardRow>();
    const awardBySlot = new Map<number, AwardRow>();
    for (const award of awardsList) {
      awardById.set(award.$id, award);
      awardBySlot.set(award.slotNumber, award);
    }

    const voteByStubId = new Map<string, VoteRow>();
    for (const vote of votes) {
      voteByStubId.set(vote.ticketStubId, vote);
    }

    const boothById = new Map<string, BoothRow>();
    for (const booth of booths) {
      boothById.set(booth.$id, booth);
    }

    const scannerById = new Map<string, UserRow>();
    for (const scanner of scanners) {
      scannerById.set(scanner.$id, scanner);
    }

    const formattedStubs = stubRows.map((stub) => {
      const award = (stub.awardId ? awardById.get(stub.awardId) : undefined) ?? awardBySlot.get(stub.slotNumber);
      const vote = voteByStubId.get(stub.$id);
      const booth = vote ? boothById.get(vote.boothId) : undefined;
      const scannedBy = vote ? scannerById.get(vote.scannedByUserId) : undefined;

      return {
        id: stub.$id,
        bingoCardId: stub.bingoCardId,
        slotNumber: stub.slotNumber,
        awardId: stub.awardId,
        stubSerial: stub.stubSerial,
        status: stub.status,
        updatedAt: stub.$updatedAt,
        award: award
          ? {
              slotNumber: award.slotNumber,
              title: award.title,
            }
          : null,
        vote: vote
          ? {
              id: vote.$id,
              ticketStubId: vote.ticketStubId,
              boothId: vote.boothId,
              awardId: vote.awardId,
              scannedByUserId: vote.scannedByUserId,
              scannedAt: vote.scannedAt ?? vote.$createdAt,
              booth: booth
                ? {
                    code: booth.code,
                    projectTitle: booth.projectTitle,
                    capstoneCategory: booth.capstoneCategory,
                    tableNumber: booth.tableNumber,
                  }
                : null,
              scannedByUser: scannedBy
                ? {
                    id: scannedBy.$id,
                    fullName: scannedBy.fullName,
                    email: scannedBy.email,
                  }
                : null,
            }
          : null,
      };
    });

    return NextResponse.json({
      success: true,
      card: {
        id: card.$id,
        cardSerial: card.cardSerial,
        masterQrHash: card.masterQrHash,
        transactionId: card.transactionId,
        status: card.status,
        pdfBatchId: card.pdfBatchId,
        activatedAt: card.activatedAt,
        createdAt: card.$createdAt,
        updatedAt: card.$updatedAt,
        transaction: transactionRow
          ? {
              id: transactionRow.$id,
              buyerName: transactionRow.buyerName,
              buyerType: transactionRow.buyerType,
              studentNumber: transactionRow.studentNumber,
              program: transactionRow.program,
              yearAndSection: transactionRow.yearAndSection,
              affiliation: transactionRow.affiliation,
              contactInfo: transactionRow.contactInfo,
              paymentMethod: transactionRow.paymentMethod,
              amountPaid: transactionRow.amountPaid,
              createdAt: transactionRow.$createdAt,
              processedByUser: processedByUser
                ? {
                    id: processedByUser.$id,
                    fullName: processedByUser.fullName,
                    email: processedByUser.email,
                    role: processedByUser.role,
                  }
                : null,
            }
          : null,
        pdfBatch: pdfBatchRow
          ? {
              batchNumber: pdfBatchRow.batchNumber,
              fileName: pdfBatchRow.fileName,
            }
          : null,
        stubs: formattedStubs,
      },
    });
  } catch (error) {
    console.error('Failed to inspect bingo card:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_INSPECT_CARD' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const body = await readBoundedJson(request, 2048);
    const parsed = UpdateCardStatusSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { cardId, action } = parsed.data;
    const clientIp = getClientIp(request);
    const actionName = action === 'VOID' ? 'ADMIN_VOID_CARD' : 'ADMIN_RESTORE_CARD';

    // Atomically transition card status and cascade unredeemed stub states inside an OCC transaction
    const outcome = await runTablesDbTransaction(async (tx) => {

      let currentCard: BingoCardRow;
      try {
        currentCard = await tx.tablesDB.getRow<BingoCardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          rowId: cardId,
        });
      } catch (error) {
        if (isNotFoundError(error)) {
          return { kind: 'not_found' as const };
        }
        throw error;
      }

      if (action === 'VOID') {
        await tx.tablesDB.updateRow<BingoCardRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.BINGO_CARDS,
          rowId: cardId,
          data: { status: CardStatus.VOID },
          transactionId: tx.transactionId,
        });

        // Transition unredeemed stubs to VOID status to prevent unauthorized voting attempts
        await tx.tablesDB.updateRows<TicketStubRow>({
          databaseId: tx.databaseId,
          tableId: CORE_TABLES.TICKET_STUBS,
          data: { status: StubStatus.VOID },
          queries: [
            Query.equal('bingoCardId', cardId),
            Query.equal('status', [StubStatus.ACTIVATED, StubStatus.INACTIVE]),
          ],
          transactionId: tx.transactionId,
        });

        await recordAuditLog({
          userId: session.userId,
          actorName: session.fullName,
          actorEmail: session.email,
          actorRole: session.role,
          action: actionName,
          resource: 'CARDS',
          summary: createHumanReadableSummary(actionName, {
            actorName: session.fullName,
            actorRole: session.role,
            cardSerial: currentCard.cardSerial,
            reason: 'Damaged / Voided by Admin',
          }),
          details: {
            cardId,
            cardSerial: currentCard.cardSerial,
            previousStatus: currentCard.status,
            newStatus: CardStatus.VOID,
          },
          ipAddress: clientIp,
          transactionId: tx.transactionId,
        });

        return {
          kind: 'updated' as const,
          card: {
            ...currentCard,
            id: currentCard.$id,
            status: CardStatus.VOID,
          },
        };
      }

      // Restore card to ACTIVATED if bound to a buyer transaction, otherwise GENERATED
      if (currentCard.status !== CardStatus.VOID) {
        return {
          kind: 'updated' as const,
          card: {
            ...currentCard,
            id: currentCard.$id,
          },
        };
      }

      const restoredStatus = currentCard.transactionId ? CardStatus.ACTIVATED : CardStatus.GENERATED;

      await tx.tablesDB.updateRow<BingoCardRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.BINGO_CARDS,
        rowId: cardId,
        data: { status: restoredStatus },
        transactionId: tx.transactionId,
      });

      // Restore previously voided stubs back to their appropriate pre-void state
      await tx.tablesDB.updateRows<TicketStubRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.TICKET_STUBS,
        data: {
          status: restoredStatus === CardStatus.ACTIVATED ? StubStatus.ACTIVATED : StubStatus.INACTIVE,
        },
        queries: [
          Query.equal('bingoCardId', cardId),
          Query.equal('status', StubStatus.VOID),
        ],
        transactionId: tx.transactionId,
      });

      await recordAuditLog({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: actionName,
        resource: 'CARDS',
        summary: createHumanReadableSummary(actionName, {
          actorName: session.fullName,
          actorRole: session.role,
          cardSerial: currentCard.cardSerial,
          reason: 'Restored by Admin',
        }),
        details: {
          cardId,
          cardSerial: currentCard.cardSerial,
          previousStatus: currentCard.status,
          newStatus: restoredStatus,
        },
        ipAddress: clientIp,
        transactionId: tx.transactionId,
      });

      return {
        kind: 'updated' as const,
        card: {
          ...currentCard,
          id: currentCard.$id,
          status: restoredStatus,
        },
      };
    });

    if (outcome.kind === 'not_found') {
      return NextResponse.json(
        { success: false, error: 'CARD_NOT_FOUND' },
        { status: 404 }
      );
    }

    void broadcastAuditEvent({
      eventType: 'AUDIT_EVENT',
      action: actionName,
      resource: 'CARDS',
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      card: outcome.card,
    });
  } catch (error) {
    console.error('Failed to update bingo card status:', error);
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_UPDATE_CARD_STATUS' },
      { status: 500 }
    );
  }
}
