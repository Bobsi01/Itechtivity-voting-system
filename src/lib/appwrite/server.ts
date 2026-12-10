import { Client, Storage, TablesDB, Functions, ID } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';

export {
  VoteBroadcastSchema,
  type VoteBroadcastPayload,
  BatchBroadcastSchema,
  type BatchBroadcastPayload,
  RegistrationBroadcastSchema,
  type RegistrationBroadcastPayload,
  CardBatchActivatedBroadcastSchema,
  type CardBatchActivatedBroadcastPayload,
  SystemConfigBroadcastSchema,
  type SystemConfigBroadcastPayload,
  AuditBroadcastSchema,
  type AuditBroadcastPayload,
} from './schemas';

import {
  VoteBroadcastSchema,
  type VoteBroadcastPayload,
  BatchBroadcastSchema,
  type BatchBroadcastPayload,
  RegistrationBroadcastSchema,
  type RegistrationBroadcastPayload,
  CardBatchActivatedBroadcastSchema,
  type CardBatchActivatedBroadcastPayload,
  SystemConfigBroadcastSchema,
  type SystemConfigBroadcastPayload,
  AuditBroadcastSchema,
  type AuditBroadcastPayload,
} from './schemas';

let serverClient: Client | null = null;
let storageClient: Storage | null = null;
let tablesDBClient: TablesDB | null = null;
let functionsClient: Functions | null = null;

export function isAppwriteServerConfigured(): boolean {

  const apiKey = process.env.APPWRITE_API_KEY || '';
  const endpoint = process.env.APPWRITE_ENDPOINT || '';

  if (
    !apiKey ||
    apiKey.includes('placeholder') ||
    apiKey === 'local_appwrite_server_key' ||
    !endpoint ||
    endpoint.includes('localhost:8080')
  ) {
    return false;
  }

  return true;
}

function getServerClient(): {
  client: Client;
  storage: Storage;
  tablesDB: TablesDB;
  functions: Functions;
} {

  if (!serverClient) {
    serverClient = new Client()
      .setEndpoint(process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1')
      .setProject(process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027')
      .setKey(process.env.APPWRITE_API_KEY || 'local_appwrite_server_key');

    storageClient = new Storage(serverClient);
    tablesDBClient = new TablesDB(serverClient);
    functionsClient = new Functions(serverClient);
  }

  return {
    client: serverClient,
    storage: storageClient!,
    tablesDB: tablesDBClient!,
    functions: functionsClient!,
  };
}

/**
 * Broadcasts a verified vote event via Appwrite Realtime WebSockets.
 * Offloads live WebSocket connections from the Next.js server to Appwrite Cloud.
 */
export async function broadcastVoteEvent(payload: VoteBroadcastPayload): Promise<void> {

  try {
    const validated = VoteBroadcastSchema.parse(payload);
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.APPWRITE_VOTES_TABLE_ID ||
      process.env.APPWRITE_VOTES_COLLECTION_ID ||
      'votes';

    await tablesDB.createRow({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: validated,
    });
  } catch (error) {
    console.warn('[Appwrite Realtime Broadcast Fallback]:', payload?.boothCode, payload?.awardTitle, error);
  }
}

/**
 * Broadcasts a PDF batch status event via Appwrite Realtime WebSockets.
 * Notifies production operators of batch completion or failures.
 */
export async function broadcastBatchEvent(payload: BatchBroadcastPayload): Promise<void> {

  try {
    const validated = BatchBroadcastSchema.parse(payload);
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.APPWRITE_PDF_BATCHES_TABLE_ID ||
      process.env.APPWRITE_PDF_BATCHES_COLLECTION_ID ||
      'pdf_batches';

    await tablesDB.createRow({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: validated,
    });
  } catch (error) {
    console.warn('[Appwrite Batch Broadcast Fallback]:', payload?.batchNumber, error);
  }
}

/**
 * Broadcasts a sanitized registration event signal via Appwrite Realtime WebSockets.
 * Omits all attendee PII to synchronize concurrent cashier counters safely.
 */
export async function broadcastRegistrationEvent(payload: RegistrationBroadcastPayload): Promise<void> {

  try {
    const validated = RegistrationBroadcastSchema.parse(payload);
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.APPWRITE_SYSTEM_EVENTS_TABLE_ID ||
      process.env.APPWRITE_SYSTEM_EVENTS_COLLECTION_ID ||
      'system_events';

    await tablesDB.createRow({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: validated,
    });
  } catch (error) {
    console.warn('[Appwrite Registration Broadcast Fallback]:', error);
  }
}

/**
 * Broadcasts a sanitized card batch activation signal via Appwrite Realtime WebSockets.
 * Synchronizes available inventory counts without exposing purchaser details.
 */
export async function broadcastCardActivationEvent(payload: CardBatchActivatedBroadcastPayload): Promise<void> {

  try {
    const validated = CardBatchActivatedBroadcastSchema.parse(payload);
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.APPWRITE_SYSTEM_EVENTS_TABLE_ID ||
      process.env.APPWRITE_SYSTEM_EVENTS_COLLECTION_ID ||
      'system_events';

    await tablesDB.createRow({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: validated,
    });
  } catch (error) {
    console.warn('[Appwrite Card Activation Broadcast Fallback]:', error);
  }
}

/**
 * Broadcasts system configuration and emergency voting freeze alerts.
 * Notifies exhibitor scanners and live displays of administrative lockdowns.
 */
export async function broadcastSystemConfigEvent(
  payload: Omit<SystemConfigBroadcastPayload, 'isRegistrationOpen'> & {
    isRegistrationOpen?: boolean;
  }
): Promise<void> {

  try {
    const validated = SystemConfigBroadcastSchema.parse({
      ...payload,
      isRegistrationOpen: payload.isRegistrationOpen ?? true,
    });
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.APPWRITE_SYSTEM_EVENTS_TABLE_ID ||
      process.env.APPWRITE_SYSTEM_EVENTS_COLLECTION_ID ||
      'system_events';

    await tablesDB.createRow({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: validated,
    });
  } catch (error) {
    console.warn('[Appwrite System Config Broadcast Fallback]:', error);
  }
}

/**
 * Broadcasts a sanitized security audit log notification signal.
 * Alerts administrators to critical security actions without leaking sensitive parameters.
 */
export async function broadcastAuditEvent(payload: AuditBroadcastPayload): Promise<void> {

  try {
    const validated = AuditBroadcastSchema.parse(payload);
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.APPWRITE_SYSTEM_EVENTS_TABLE_ID ||
      process.env.APPWRITE_SYSTEM_EVENTS_COLLECTION_ID ||
      'system_events';

    await tablesDB.createRow({
      databaseId,
      tableId,
      rowId: ID.unique(),
      data: validated,
    });
  } catch (error) {
    console.warn('[Appwrite Audit Broadcast Fallback]:', error);
  }
}

/**
 * Triggers the compute-leaderboard-snapshot Appwrite Function asynchronously.
 * Votes no longer call this: nothing reads leaderboard_cache, and running the function on
 * every vote cost two executions and about 14 Appwrite calls. Kept for manual refreshes
 * until the owner decides whether to delete the function (performance plan, D3).
 */
export async function triggerLeaderboardSnapshot(): Promise<void> {

  try {
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { functions } = getServerClient();
    await functions.createExecution({
      functionId: 'compute-leaderboard-snapshot',
      body: JSON.stringify({ triggeredAt: new Date().toISOString() }),
      async: true,
    });
  } catch (error) {
    console.warn('[Appwrite Leaderboard Snapshot Trigger Fallback]:', error);
  }
}

/**
 * Streams a generated A4 PDF batch buffer to Appwrite Cloud Storage (bingo-cards-pdf bucket).
 * Returns the Appwrite fileId when Appwrite Cloud is configured, or null in local-only mode.
 */
export async function uploadBatchPdfToAppwrite(
  fileBuffer: Buffer,
  fileName: string
): Promise<string | null> {

  if (!isAppwriteServerConfigured()) {
    return null;
  }

  try {
    const { storage } = getServerClient();
    const bucketId = process.env.APPWRITE_STORAGE_BUCKET_ID || 'bingo-cards-pdf';
    const inputFile = InputFile.fromBuffer(fileBuffer, fileName);

    const uploadedFile = await storage.createFile({
      bucketId,
      fileId: ID.unique(),
      file: inputFile,
    });
    return uploadedFile.$id;
  } catch (error) {
    console.warn('[Appwrite Storage Upload Fallback]:', error);
    return null;
  }
}

/**
 * Downloads a batch PDF buffer from Appwrite Cloud Storage by fileId when local ephemeral disk is empty.
 */
export async function downloadBatchPdfFromAppwrite(fileId: string): Promise<Buffer | null> {

  if (!isAppwriteServerConfigured() || !fileId) {
    return null;
  }

  try {
    const { storage } = getServerClient();
    const bucketId = process.env.APPWRITE_STORAGE_BUCKET_ID || 'bingo-cards-pdf';
    const arrayBuffer = await storage.getFileView({ bucketId, fileId });
    return Buffer.from(arrayBuffer);
  } catch (error) {
    console.warn('[Appwrite Storage Download Fallback]:', error);
    return null;
  }
}

/**
 * Triggers an asynchronous Appwrite Function execution (async: true) for batch PDF generation.
 * The serverless function renders the A4 vector PDF, uploads to Appwrite Storage, updates TablesDB,
 * and broadcasts a Realtime WebSocket notification on completion.
 */
export async function triggerAppwritePdfGeneration(batchPayload: {
  batchId: string;
  batchNumber: number;
  totalCards: number;
  fileName: string;
  awardsList: Array<{ slotNumber: number; title: string }>;
}): Promise<{ success: boolean; executionId?: string; status?: string; error?: string }> {

  if (!isAppwriteServerConfigured()) {
    return { success: false, error: 'APPWRITE_NOT_CONFIGURED' };
  }

  try {
    const { functions } = getServerClient();
    const functionId = process.env.APPWRITE_FUNCTION_ID || 'generate-bingo-pdf';

    const execution = await functions.createExecution({
      functionId,
      body: JSON.stringify(batchPayload),
      async: true,
    });

    return {
      success: true,
      executionId: execution.$id,
      status: execution.status,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Appwrite Function execution failed';
    return { success: false, error: message };
  }
}

export interface BoothLogoPreviewOptions {
  width?: number;
  height?: number;
  quality?: number;
}

/**
 * Builds an Appwrite Storage WebP preview URL for UI booth logo rendering
 * while preserving raw /view downloads for PDFKit print generation.
 */
export function getBoothLogoPreviewUrl(
  fileId: string,
  options: BoothLogoPreviewOptions = {}
): string {

  const endpoint = (process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1').replace(/\/$/, '');
  const projectId = process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027';
  const bucketId = process.env.APPWRITE_BOOTH_LOGOS_BUCKET_ID || 'booth-logos';

  const params = new URLSearchParams({
    project: projectId,
    output: 'webp',
    quality: String(options.quality ?? 85),
  });

  if (options.width && options.width > 0) {
    params.set('width', String(options.width));
  }
  if (options.height && options.height > 0) {
    params.set('height', String(options.height));
  }

  return `${endpoint}/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(fileId)}/preview?${params.toString()}`;
}

/**
 * Uploads a booth logo/icon image buffer to Appwrite Cloud Storage (booth-logos bucket).
 * Returns the WebP preview URL, raw view URL, and file ID, or null if Appwrite is not configured.
 */
export async function uploadBoothLogoToAppwrite(
  fileBuffer: Buffer,
  fileName: string
): Promise<{ fileId: string; viewUrl: string; previewUrl: string } | null> {

  if (!isAppwriteServerConfigured()) {
    return null;
  }

  try {
    const { storage } = getServerClient();
    const bucketId = process.env.APPWRITE_BOOTH_LOGOS_BUCKET_ID || 'booth-logos';
    const inputFile = InputFile.fromBuffer(fileBuffer, fileName);

    const uploadedFile = await storage.createFile({
      bucketId,
      fileId: ID.unique(),
      file: inputFile,
    });
    const endpoint = (process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1').replace(/\/$/, '');
    const projectId = process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027';
    const viewUrl = `${endpoint}/storage/buckets/${bucketId}/files/${uploadedFile.$id}/view?project=${projectId}`;
    const previewUrl = getBoothLogoPreviewUrl(uploadedFile.$id, { width: 256, height: 256 });

    return {
      fileId: uploadedFile.$id,
      viewUrl,
      previewUrl,
    };
  } catch (error) {
    console.warn('[Appwrite Booth Logo Upload Fallback]:', error);
    return null;
  }
}

/**
 * Downloads a raw booth logo buffer from Appwrite Cloud Storage by fileId for PDFKit rendering.
 */
export async function downloadBoothLogoFromAppwrite(fileId: string): Promise<Buffer | null> {

  if (!isAppwriteServerConfigured() || !fileId) {
    return null;
  }

  try {
    const bucketId = process.env.APPWRITE_BOOTH_LOGOS_BUCKET_ID || 'booth-logos';
    const endpoint = process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
    const projectId = process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027';
    const url = `${endpoint}/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(fileId)}/view`;
    const response = await fetch(url, {
      headers: { 'X-Appwrite-Project': projectId, 'X-Appwrite-Key': process.env.APPWRITE_API_KEY || '' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.body) return null;

    const maxBytes = 3 * 1024 * 1024;
    if (Number(response.headers.get('content-length')) > maxBytes) {
      await response.body.cancel();
      return null;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let byteLength = 0;
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        byteLength += result.value.byteLength;
        if (byteLength > maxBytes) {
          await reader.cancel();
          return null;
        }
        chunks.push(result.value);
      }
      return Buffer.concat(chunks);
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    console.warn('[Appwrite Booth Logo Download Fallback]:', error);
    return null;
  }
}
