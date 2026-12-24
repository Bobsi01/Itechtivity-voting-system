import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import {
  buildCardClaimOperation,
  CardStatus,
  CORE_TABLES,
  isNotFoundError,
  isTransactionConflictError,
  runTablesDbTransaction,
  stageOperations,
  type BingoCardRow,
  type RegistrationTransactionRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { buildAuditLogRow, createHumanReadableSummary } from '@/lib/audit/log';
import { broadcastAuditEvent } from '@/lib/appwrite/server';
import { formatPaymentMethod, refundableAmount } from '@/lib/registration/payment';
import { getClientIp } from '@/lib/security/rate-limiter';

const RefundCardSchema = z.object({
  cardId: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
}).strict();

const REFUSALS = {
  notFound: { status: 404, error: 'CARD_NOT_FOUND', message: 'That card no longer exists.' },
  notVoid: { status: 409, error: 'CARD_NOT_VOID', message: 'Void this card first. Only a voided card can be refunded.' },
  nothingPaid: { status: 409, error: 'NOTHING_TO_REFUND', message: 'No payment is recorded for this card, so there is nothing to refund.' },
  changed: { status: 409, error: 'CARD_CHANGED', message: 'That card changed just now. Inspect it again, then retry.' },
} as const;

type Refusal = (typeof REFUSALS)[keyof typeof REFUSALS];

function refuse({ status, error, message }: Refusal) {

  return NextResponse.json({ success: false, error, message }, { status });
}

/** Records that a voided card's payment was given back. It moves no money and never reads or writes votes. */
export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const parsed = RefundCardSchema.safeParse(await readBoundedJson(request, 1024));
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'VALIDATION_FAILED' }, { status: 400 });
    }

    const { cardId } = parsed.data;
    const clientIp = getClientIp(request);
    const orNull = (error: unknown) => (isNotFoundError(error) ? null : Promise.reject(error));

    const outcome = await runTablesDbTransaction<{ refusal: Refusal } | { changed: boolean; amount: number }>(async (tx) => {

      const card = await tx.tablesDB
        .getRow<BingoCardRow>({ databaseId: tx.databaseId, tableId: CORE_TABLES.BINGO_CARDS, rowId: cardId })
        .catch(orNull);

      if (!card) return { refusal: REFUSALS.notFound };
      if (card.status !== CardStatus.VOID) return { refusal: REFUSALS.notVoid };
      if (card.refundedAmount) return { changed: false, amount: card.refundedAmount };

      const sale = card.transactionId
        ? await tx.tablesDB
            .getRow<RegistrationTransactionRow>({ databaseId: tx.databaseId, tableId: CORE_TABLES.REGISTRATION_TRANSACTIONS, rowId: card.transactionId })
            .catch(orNull)
        : null;
      const amount = sale ? refundableAmount(sale) : 0;
      if (!sale || amount === 0) return { refusal: REFUSALS.nothingPaid };

      const auditRow = buildAuditLogRow({
        userId: session.userId,
        actorName: session.fullName,
        actorEmail: session.email,
        actorRole: session.role,
        action: 'ADMIN_REFUND_CARD',
        resource: 'CARDS',
        summary: createHumanReadableSummary('ADMIN_REFUND_CARD', {
          actorName: session.fullName,
          actorRole: session.role,
          cardSerial: card.cardSerial,
          buyerName: sale.buyerName,
          paymentMethod: formatPaymentMethod(sale.paymentMethod),
          amount,
        }),
        details: {
          cardId,
          cardSerial: card.cardSerial,
          transactionId: sale.$id,
          paymentMethod: sale.paymentMethod,
          amount,
        },
        ipAddress: clientIp,
      });

      await stageOperations(tx, [
        buildCardClaimOperation(card),
        { action: 'update', tableId: CORE_TABLES.BINGO_CARDS, rowId: cardId, data: { refundedAmount: amount } },
        { action: 'create', tableId: CORE_TABLES.AUDIT_LOGS, rowId: auditRow.rowId, data: auditRow.data },
      ]);

      return { changed: true, amount };
    });

    if ('refusal' in outcome) return refuse(outcome.refusal);

    if (outcome.changed) {
      void broadcastAuditEvent({
        eventType: 'AUDIT_EVENT',
        action: 'ADMIN_REFUND_CARD',
        resource: 'CARDS',
        timestamp: new Date().toISOString(),
      });
    }

    return NextResponse.json({ success: true, ...outcome });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (isTransactionConflictError(error)) return refuse(REFUSALS.changed);

    console.error('Failed to refund a card:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_REFUND_CARD' }, { status: 500 });
  }
}
