import { Client, TablesDB } from 'node-appwrite';

/**
 * Builds an authenticated Appwrite TablesDB client and database identifiers
 * for aggregating core tallies into the sanitized Realtime leaderboard cache.
 */
export function createAppwriteTablesDbConfig(environment = process.env) {

  const apiKey = environment.APPWRITE_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_APPWRITE_API_KEY');
  }

  const endpoint = environment.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
  const projectId = environment.APPWRITE_PROJECT_ID || 'itechtivity-2027';
  const coreDatabaseId = environment.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';
  const realtimeDatabaseId = environment.APPWRITE_DATABASE_ID || 'itech2027-db';
  const leaderboardTableId =
    environment.APPWRITE_LEADERBOARD_TABLE_ID ||
    environment.APPWRITE_LEADERBOARD_COLLECTION_ID ||
    'leaderboard_cache';

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  return {
    tablesDB: new TablesDB(client),
    coreDatabaseId,
    realtimeDatabaseId,
    leaderboardTableId,
  };
}
