export const CARD_PRICE_PESOS = 50;

export const PAYMENT_METHODS = ['CASH', 'GCASH', 'COMPLIMENTARY'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  GCASH: 'GCash',
  COMPLIMENTARY: 'Complimentary',
};

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface SaleRecord {
  $id?: string;
  quantityBought: number;
  paymentMethod: PaymentMethod | null;
  amountPaid: number | null;
}

/** A card row; only voided cards that were refunded carry an amount. */
interface RefundRecord {
  transactionId: string | null;
  refundedAmount?: number | null;
}

export interface SalesSummary {
  cardsSold: number;
  cash: number;
  gcash: number;
  complimentaryCards: number;
  notRecordedCards: number;
  /** Pesos given back, already taken out of `cash` and `gcash`. */
  refunded: number;
}

export function amountDue(method: PaymentMethod, quantity: number): number {

  return method === 'COMPLIMENTARY' ? 0 : quantity * CARD_PRICE_PESOS;
}

/** One card's share of what the buyer paid, or 0 when no payment was recorded. */
export function refundableAmount(sale: Omit<SaleRecord, '$id'>): number {

  const isPaid = sale.paymentMethod === 'CASH' || sale.paymentMethod === 'GCASH';
  if (!isPaid || !sale.amountPaid || sale.quantityBought < 1) return 0;

  return Math.floor(sale.amountPaid / sale.quantityBought);
}

/** Pesos given back per sale ID. */
export function sumRefundsBySale(cards: RefundRecord[]): Map<string, number> {

  const refunds = new Map<string, number>();
  for (const { transactionId, refundedAmount } of cards) {
    if (!transactionId || !refundedAmount) continue;
    refunds.set(transactionId, (refunds.get(transactionId) ?? 0) + refundedAmount);
  }

  return refunds;
}

/** How much a cash payment is short. A blank amount means the buyer paid exactly what is due. */
export function cashShortfall(method: PaymentMethod, tendered: string, due: number): number {

  if (method !== 'CASH' || !tendered.trim()) return 0;

  const paid = Number(tendered);
  return Math.max(0, due - (Number.isFinite(paid) ? paid : 0));
}

/** Sales made before payments were stored have no method. */
export function formatPaymentMethod(method: PaymentMethod | null | undefined): string {

  return method ? METHOD_LABELS[method] : 'Not recorded';
}

export function formatAmountPaid(amount: number | null | undefined): string {

  return typeof amount === 'number' ? `₱${amount.toLocaleString()}` : 'Not recorded';
}

export function summarizeSales(rows: SaleRecord[], refundedCards: RefundRecord[] = []): SalesSummary {

  const summary: SalesSummary = { cardsSold: 0, cash: 0, gcash: 0, complimentaryCards: 0, notRecordedCards: 0, refunded: 0 };
  const refunds = sumRefundsBySale(refundedCards);

  for (const row of rows) {
    const refunded = (row.$id && refunds.get(row.$id)) || 0;
    const kept = (row.amountPaid ?? 0) - refunded;
    summary.cardsSold += row.quantityBought;
    summary.refunded += refunded;
    if (row.paymentMethod === 'CASH') summary.cash += kept;
    else if (row.paymentMethod === 'GCASH') summary.gcash += kept;
    else if (row.paymentMethod === 'COMPLIMENTARY') summary.complimentaryCards += row.quantityBought;
    else summary.notRecordedCards += row.quantityBought;
  }

  return summary;
}

/** Midnight in Manila, which has no daylight saving time, as an ISO timestamp. */
export function startOfManilaDay(now: Date): string {

  const manilaDays = Math.floor((now.getTime() + MANILA_OFFSET_MS) / DAY_MS);
  return new Date(manilaDays * DAY_MS - MANILA_OFFSET_MS).toISOString();
}
