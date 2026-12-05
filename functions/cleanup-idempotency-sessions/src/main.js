import { Query } from 'node-appwrite';
import { createAppwriteTablesDbConfig } from './database-config.js';

const RETENTION_WINDOW_MS = 24 * 60 * 60 * 1000;
const DELETE_BATCH_LIMIT = 100;

/**
 * Scheduled Appwrite Function (CRON: 0 *\/6 * * *)
 * Prunes expired idempotency_logs rows older than 24 hours from itech2027-core.
 */
export default async ({ res, log, error }) => {

  if (!process.env.APPWRITE_API_KEY) {
    error('Missing APPWRITE_API_KEY environment variable.');
    return res.json({ success: false, error: 'MISSING_APPWRITE_API_KEY' }, 500);
  }

  try {
    const { tablesDB, coreDatabaseId, idempotencyTableId } = createAppwriteTablesDbConfig();
    const cutoffIso = new Date(Date.now() - RETENTION_WINDOW_MS).toISOString();

    let prunedCount = 0;

    // Delete in bounded batches to avoid exceeding per-request row limits on high-volume days
    while (true) {
      const deletedBatch = await tablesDB.deleteRows({
        databaseId: coreDatabaseId,
        tableId: idempotencyTableId,
        queries: [
          Query.lessThan('$createdAt', cutoffIso),
          Query.limit(DELETE_BATCH_LIMIT),
        ],
      });

      const batchCount = Array.isArray(deletedBatch.rows) ? deletedBatch.rows.length : 0;
      prunedCount += batchCount;

      if (batchCount < DELETE_BATCH_LIMIT) {
        break;
      }
    }

    log(`Pruned ${prunedCount} expired idempotency_logs rows created before ${cutoffIso}.`);

    return res.json({
      success: true,
      prunedCount,
      cutoffIso,
      executedAt: new Date().toISOString(),
    });
  } catch (err) {
    error('Idempotency cleanup TablesDB operation failed.');
    return res.json({ success: false, error: 'IDEMPOTENCY_CLEANUP_FAILED' }, 500);
  }
};
