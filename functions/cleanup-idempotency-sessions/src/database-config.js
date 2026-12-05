import { Client, TablesDB } from 'node-appwrite';

/**
 * Builds an authenticated Appwrite TablesDB client and core database target
 * for scheduled idempotency cleanup.
 */
export function createAppwriteTablesDbConfig(environment = process.env) {

  const apiKey = environment.APPWRITE_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_APPWRITE_API_KEY');
  }

  const endpoint = environment.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
  const projectId = environment.APPWRITE_PROJECT_ID || 'itechtivity-2027';
  const coreDatabaseId = environment.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';
  const idempotencyTableId = environment.APPWRITE_IDEMPOTENCY_TABLE_ID || 'idempotency_logs';

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  return {
    tablesDB: new TablesDB(client),
    coreDatabaseId,
    idempotencyTableId,
  };
}
