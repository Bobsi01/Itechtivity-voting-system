import { Client, Storage, TablesDB } from 'node-appwrite';

/**
 * Builds authenticated Appwrite TablesDB and Storage clients for asynchronous
 * A4 Bingo Card PDF generation and inventory persistence.
 */
export function createAppwritePdfConfig(environment = process.env) {

  const apiKey = environment.APPWRITE_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_APPWRITE_API_KEY');
  }

  const endpoint = environment.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
  const projectId = environment.APPWRITE_PROJECT_ID || 'itechtivity-2027';
  const coreDatabaseId = environment.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';
  const realtimeDatabaseId = environment.APPWRITE_DATABASE_ID || 'itech2027-db';
  const bucketId = environment.APPWRITE_STORAGE_BUCKET_ID || 'bingo-cards-pdf';
  const batchesRealtimeTableId =
    environment.APPWRITE_PDF_BATCHES_TABLE_ID ||
    environment.APPWRITE_PDF_BATCHES_COLLECTION_ID ||
    'pdf_batches';

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  return {
    tablesDB: new TablesDB(client),
    storage: new Storage(client),
    coreDatabaseId,
    realtimeDatabaseId,
    bucketId,
    batchesRealtimeTableId,
  };
}
