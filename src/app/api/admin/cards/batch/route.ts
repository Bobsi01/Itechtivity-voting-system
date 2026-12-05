import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import {
  CardStatus,
  CORE_TABLES,
  getCoreDatabaseId,
  listAllRows,
  type AcademicProgramRow,
  type AwardRow,
  type BingoCardRow,
  type PdfBatchRow,
  type RegistrationTransactionRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';

export async function GET() {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const databaseId = getCoreDatabaseId();

    const [batches, allCards, allTransactions, programs, awards] = await Promise.all([
      listAllRows<PdfBatchRow>(
        CORE_TABLES.PDF_BATCHES,
        [Query.orderDesc('batchNumber')],
        databaseId
      ),
      listAllRows<BingoCardRow>(
        CORE_TABLES.BINGO_CARDS,
        [Query.orderAsc('cardSerial')],
        databaseId
      ),
      listAllRows<RegistrationTransactionRow>(
        CORE_TABLES.REGISTRATION_TRANSACTIONS,
        [],
        databaseId
      ),
      listAllRows<AcademicProgramRow>(
        CORE_TABLES.ACADEMIC_PROGRAMS,
        [Query.equal('isActive', true), Query.orderAsc('order')],
        databaseId
      ),
      listAllRows<AwardRow>(
        CORE_TABLES.AWARDS,
        [Query.orderAsc('slotNumber'), Query.limit(6)],
        databaseId
      ),
    ]);

    const transactionById = new Map<string, RegistrationTransactionRow>();
    for (const tx of allTransactions) {
      transactionById.set(tx.$id, tx);
    }

    const cardsByBatchId = new Map<string, BingoCardRow[]>();
    let totalGenerated = 0;
    let totalActivated = 0;
    let totalVoid = 0;

    for (const card of allCards) {
      if (card.status === CardStatus.GENERATED) totalGenerated += 1;
      else if (card.status === CardStatus.ACTIVATED) totalActivated += 1;
      else if (card.status === CardStatus.VOID) totalVoid += 1;

      if (card.pdfBatchId) {
        const list = cardsByBatchId.get(card.pdfBatchId) ?? [];
        list.push(card);
        cardsByBatchId.set(card.pdfBatchId, list);
      }
    }

    const formattedBatches = batches.map((batch) => {
      const batchCards = cardsByBatchId.get(batch.$id) ?? [];
      const total = batchCards.length;
      const generated = batchCards.filter((card) => card.status === CardStatus.GENERATED).length;
      const activated = batchCards.filter((card) => card.status === CardStatus.ACTIVATED).length;
      const voidCount = batchCards.filter((card) => card.status === CardStatus.VOID).length;

      const serials = batchCards.map((card) => card.cardSerial).sort();
      const firstSerial = serials.length > 0 ? serials[0] : null;
      const lastSerial = serials.length > 0 ? serials[serials.length - 1] : null;

      return {
        id: batch.$id,
        batchNumber: batch.batchNumber,
        fileName: batch.fileName,
        totalCards: batch.totalCards,
        totalSheets: batch.totalSheets,
        status: batch.status,
        createdAt: batch.$createdAt,
        counts: {
          total,
          generated,
          activated,
          void: voidCount,
        },
        firstSerial,
        lastSerial,
        cards: batchCards.map((card) => {
          const tx = card.transactionId ? transactionById.get(card.transactionId) : undefined;
          return {
            id: card.$id,
            cardSerial: card.cardSerial,
            status: card.status,
            activatedAt: card.activatedAt,
            buyerName: tx?.buyerName || null,
            buyerType: tx?.buyerType || null,
            program: tx?.program || null,
            yearAndSection: tx?.yearAndSection || null,
          };
        }),
      };
    });

    return NextResponse.json({
      success: true,
      batches: formattedBatches,
      programs: programs.map((program) => ({
        code: program.code,
        name: program.name,
      })),
      awards: awards.slice(0, 6).map((award) => ({
        slotNumber: award.slotNumber,
        title: award.title,
      })),
      summary: {
        totalCards: allCards.length,
        totalGenerated,
        totalActivated,
        totalVoid,
      },
    });
  } catch (error) {
    console.error('Failed to retrieve batch activation telemetry:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_LOAD_BATCH_METRICS' },
      { status: 500 }
    );
  }
}

export async function POST() {

  return NextResponse.json(
    {
      success: false,
      error: 'NOT_FOUND',
      message: 'Batch card activation has been permanently deprecated.',
    },
    { status: 404 }
  );
}
