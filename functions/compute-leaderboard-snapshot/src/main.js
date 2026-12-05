import { Query } from 'node-appwrite';
import { createAppwriteTablesDbConfig } from './database-config.js';

const PAGE_SIZE = 100;
const LEADERBOARD_ROW_ID = 'latest-tally';

/**
 * Fetches all rows from a TablesDB table using cursor pagination (Query.limit(100))
 * to bypass the default 25-row list ceiling.
 */
async function listAllTableRows(tablesDB, databaseId, tableId, baseQueries = []) {

  const collectedRows = [];
  let cursorAfter = null;

  while (true) {
    const queries = [
      ...baseQueries,
      Query.limit(PAGE_SIZE),
      ...(cursorAfter ? [Query.cursorAfter(cursorAfter)] : []),
    ];

    const page = await tablesDB.listRows({
      databaseId,
      tableId,
      queries,
    });

    const rows = Array.isArray(page.rows) ? page.rows : [];
    collectedRows.push(...rows);

    if (rows.length < PAGE_SIZE) {
      break;
    }

    cursorAfter = rows[rows.length - 1].$id;
  }

  return collectedRows;
}

/**
 * Aggregates live vote tallies per award and booth from itech2027-core TablesDB
 * and upserts leaderboard_cache/latest-tally in itech2027-db.
 */
export default async ({ res, log, error }) => {

  if (!process.env.APPWRITE_API_KEY) {
    error('Missing APPWRITE_API_KEY.');
    return res.json({ success: false, error: 'MISSING_CONFIGURATION' }, 500);
  }

  try {
    const {
      tablesDB,
      coreDatabaseId,
      realtimeDatabaseId,
      leaderboardTableId,
    } = createAppwriteTablesDbConfig();

    const [tallies, booths, awards] = await Promise.all([
      listAllTableRows(tablesDB, coreDatabaseId, 'booth_award_tallies', [
        Query.greaterThan('voteCount', 0),
      ]),
      listAllTableRows(tablesDB, coreDatabaseId, 'booths'),
      listAllTableRows(tablesDB, coreDatabaseId, 'awards', [
        Query.equal('isActive', true),
        Query.orderAsc('slotNumber'),
      ]),
    ]);

    const awardMap = new Map(awards.map((award) => [award.$id, award]));
    const boothMap = new Map(booths.map((booth) => [booth.$id, booth]));

    const standings = [];
    for (const tally of tallies) {
      const award = awardMap.get(tally.awardId);
      const booth = boothMap.get(tally.boothId);
      const voteCount = Number(tally.voteCount ?? 0);

      if (!award || !booth || voteCount <= 0) {
        continue;
      }

      standings.push({
        awardId: award.$id,
        slotNumber: award.slotNumber,
        awardTitle: award.title,
        boothId: booth.$id,
        boothCode: booth.code,
        projectTitle: booth.projectTitle,
        voteCount,
      });
    }

    standings.sort((left, right) => {
      if (left.slotNumber !== right.slotNumber) {
        return left.slotNumber - right.slotNumber;
      }
      if (right.voteCount !== left.voteCount) {
        return right.voteCount - left.voteCount;
      }
      return String(left.boothCode).localeCompare(String(right.boothCode));
    });

    const updatedAt = new Date().toISOString();
    const snapshotPayload = {
      generatedAt: updatedAt,
      standings,
    };

    // Upsert single row 'latest-tally' to prevent unbounded cache row growth
    await tablesDB.upsertRow({
      databaseId: realtimeDatabaseId,
      tableId: leaderboardTableId,
      rowId: LEADERBOARD_ROW_ID,
      data: {
        snapshotJson: JSON.stringify(snapshotPayload),
        updatedAt,
      },
    });

    log(`Cached leaderboard snapshot with ${standings.length} booth-award entries.`);

    return res.json({
      success: true,
      entriesCached: standings.length,
      updatedAt,
    });
  } catch (err) {
    error('Leaderboard snapshot operation failed.');
    return res.json({ success: false, error: 'SNAPSHOT_COMPUTATION_FAILED' }, 500);
  }
};
