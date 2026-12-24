import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import {
  CardStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  listAllRows,
  type BingoCardRow,
  type RegistrationTransactionRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { startOfManilaDay, summarizeSales } from '@/lib/registration/payment';

/** Today's sales of the signed-in account, plus the cards sold by every desk. */
export async function GET() {

  const session = await getCurrentUser();
  if (!session || (session.role !== 'REGISTRATION' && session.role !== 'ADMIN')) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED_REGISTRATION_ACTION' },
      { status: 403 }
    );
  }

  try {
    const [sales, soldCards, voidedSoldCards] = await Promise.all([
      listAllRows<RegistrationTransactionRow>(CORE_TABLES.REGISTRATION_TRANSACTIONS, [
        Query.equal('processedByUserId', session.userId),
        Query.greaterThanEqual('$createdAt', startOfManilaDay(new Date())),
      ]),
      getTablesDB().listRows<BingoCardRow>({
        databaseId: getCoreDatabaseId(),
        tableId: CORE_TABLES.BINGO_CARDS,
        queries: [Query.equal('status', CardStatus.ACTIVATED), Query.limit(1)],
      }),
      listAllRows<BingoCardRow>(CORE_TABLES.BINGO_CARDS, [Query.equal('status', CardStatus.VOID), Query.isNotNull('transactionId')]),
    ]);

    return NextResponse.json({
      success: true,
      today: summarizeSales(sales, voidedSoldCards),
      venueCardsSold: soldCards.total,
    });
  } catch (error) {
    console.error('Failed to total desk sales:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_TOTAL_SALES' }, { status: 500 });
  }
}
