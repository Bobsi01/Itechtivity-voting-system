---
name: appwrite-cloud
description: >-
  Procedures for integrating Appwrite Cloud Pro: TablesDB (core `itech2027-core` persistence and
  `itech2027-db` Realtime/cache), Storage (PDF exports and booth logos with `getFilePreview` WebP
  transformations), Cloud Functions (`generate-bingo-pdf`, `compute-leaderboard-snapshot`,
  `keep-warm-orchestrator`), and Realtime WebSockets (`Channel.tablesdb`). Use when querying or
  mutating TablesDB rows, uploading/downloading PDFs or logos, invoking functions, or subscribing
  to real-time updates in Next.js. Do not use for QR cryptographic signing or PDF layout geometry.
---

# Appwrite Cloud Pro: TablesDB, Storage, Functions & Realtime Skill

> **Author:** Daniel Bobis (GitHub: @ItsMeYourNightmare)  
> **Assisted by:** OpenAI Codex and Google Gemini

---

## 1. Client & Server SDK Distinction & Database Separation

* **Server-side (Next.js Node.js 26 runtime):** Use `node-appwrite@31.3.0` (`Client`, `TablesDB`, `Storage`, `Functions`, `ID`, `Query`, `Operator`) and import `InputFile` from `'node-appwrite/file'`. Requires `APPWRITE_API_KEY`.
* **Client-side (React browsers):** Use `appwrite@29.3.1` (`Client`, `Realtime`, `Channel`, `Storage`, `ImageFormat`). Never expose `APPWRITE_API_KEY`; use `NEXT_PUBLIC_APPWRITE_*` variables only.
* **Two-Database Isolation:**
  - **`itech2027-core` (15 tables):** Authoritative domain persistence (12 domain tables + `booth_award_tallies`, `demographic_stats`, `sequence_counters`). Every table MUST use server-API-key-only permissions (`[]`) and **scalar FK strings only** (never native Appwrite relationship columns, which disable bulk `createRows`/`updateRows`/`deleteRows`). Enforce application-level cascades when deleting/voiding `ticket_stubs` for a `bingo_cards` row.
  - **`itech2027-db` (4 sanitized tables):** `votes`, `pdf_batches`, `system_events`, and `leaderboard_cache`. Isolates client Realtime broadcasts from core tables to preserve exhibitor tally isolation.
* **Strict Payload Contracts (`src/lib/appwrite/schemas.ts`):** All server broadcasts and client subscriptions must validate against `.strict()` Zod schemas (`VoteBroadcastSchema`, `BatchBroadcastSchema`, `RegistrationBroadcastSchema`, `CardBatchActivatedBroadcastSchema`, `SystemConfigBroadcastSchema`, `AuditBroadcastSchema`).

## 2. Server Setup, TablesDB & Broadcasts (`src/lib/db/tablesdb.ts` & `src/lib/appwrite/server.ts`)

Always check `isAppwriteServerConfigured()`, initialize the SDK lazily via `getServerClient()`, route multi-step mutations through `runTablesDbTransaction` (`src/lib/db/tablesdb.ts`, wrapping `createTransaction`, `updateTransaction({ commit: true })`, automatic `rollback`, and bounded retry on `409 transaction_conflict`), validate payloads with Zod, use parameterized `Query.*` helpers, and wrap non-critical Realtime broadcasts in `try/catch` so broadcast failures never roll back committed `itech2027-core` transactions:

```typescript
import { Client, TablesDB, Storage, Functions, ID } from 'node-appwrite';
import { VoteBroadcastSchema, type VoteBroadcastPayload } from './schemas';

let serverClient: Client | null = null;
let tablesDBClient: TablesDB | null = null;
let storageClient: Storage | null = null;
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

export function getServerClient(): {
  client: Client;
  tablesDB: TablesDB;
  storage: Storage;
  functions: Functions;
} {

  if (!serverClient) {
    serverClient = new Client()
      .setEndpoint(process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1')
      .setProject(process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027')
      .setKey(process.env.APPWRITE_API_KEY || 'local_appwrite_server_key');

    tablesDBClient = new TablesDB(serverClient);
    storageClient = new Storage(serverClient);
    functionsClient = new Functions(serverClient);
  }

  return {
    client: serverClient,
    tablesDB: tablesDBClient!,
    storage: storageClient!,
    functions: functionsClient!,
  };
}

// Broadcast sanitized vote event to `itech2027-db.votes` after core OCC commit succeeds
export async function broadcastVoteEvent(payload: VoteBroadcastPayload): Promise<void> {

  try {
    const validated = VoteBroadcastSchema.parse(payload);
    if (!isAppwriteServerConfigured()) {
      return;
    }

    const { tablesDB } = getServerClient();
    const databaseId = process.env.APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId = process.env.APPWRITE_VOTES_TABLE_ID || 'votes';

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
```

### Appwrite Tables, Counters & Cloud Functions
* **Monotonic Sequences (`sequence_counters`):** Reserve sequential values like `batchNumber` atomically via `Operator.increment(1)` on `itech2027-core.sequence_counters`.
* **Batch Ceiling (`MAX_BATCH_CARDS = 140`):** Keep bulk `createRows` operations inside a single TablesDB OCC transaction under the 1,000 Appwrite Pro operations/tx ceiling (140 cards x 6 stubs + 140 cards + 1 batch = 981 rows).
* **Sanitized Realtime Tables (`itech2027-db`):** `votes`, `pdf_batches`, `system_events` (multiplexed by `eventType`: `REGISTRATION_EVENT`, `CARD_BATCH_ACTIVATED`, `SYSTEM_CONFIG_EVENT`, `AUDIT_EVENT`), and `leaderboard_cache`.
* **Cloud Functions:**
  - `generate-bingo-pdf`: Asynchronous PDF batch generation and Storage upload.
  - `compute-leaderboard-snapshot`: Event-driven trigger on `tablesdb.itech2027-core.tables.votes.rows.*.create`, writing aggregated snapshots into `itech2027-db.leaderboard_cache`.
  - `cleanup-idempotency-sessions`: Scheduled cleanup of expired `idempotency_logs` rows.
  - `keep-warm-orchestrator` *(Phase 6)*: Manages toggleable Admin Event Mode scaling `itechtivity-2027-site` between `s-4vcpu-4gb` (active, auto-shutoff via `keepWarmExpiresAt`, e.g., 10h) and `s-0.5vcpu-512mb` (idle), pinging `GET /api/health/warm` with a timing-safe `X-Keep-Warm-Secret` header.

## 3. PDF Batch & Booth Logo Storage (`src/lib/appwrite/server.ts`)

Use `InputFile.fromBuffer` imported from `'node-appwrite/file'`. Return `null` when running in local-only mode (`!isAppwriteServerConfigured()`), while production callers require durable upload persistence:

```typescript
import { ID, Storage } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import { getServerClient, isAppwriteServerConfigured } from './server';

export async function uploadBatchPdfToAppwrite(
  fileBuffer: Buffer,
  fileName: string
): Promise<string | null> {

  if (!isAppwriteServerConfigured()) {
    return null;
  }

  try {
    const { storage }: { storage: Storage } = getServerClient();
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
```

* **Storage Buckets:**
  - `bingo-cards-pdf` (`APPWRITE_STORAGE_BUCKET_ID`): Stores 4-up A4 batch PDF sheets (`uploadBatchPdfToAppwrite`, `downloadBatchPdfFromAppwrite`).
  - `booth-logos` (`APPWRITE_BOOTH_LOGOS_BUCKET_ID`): Stores booth logos. Use `storage.getFilePreview` with WebP transformation for optimized UI views, and `downloadBoothLogoFromAppwrite` (3 MB bounded stream guard, 5s timeout) for raw PNG/JPEG buffers required by PDFKit.

## 4. Realtime WebSockets (`Channel.tablesdb`) & Resilient Polling (`src/lib/appwrite/client.ts`)

Browser subscriptions must initialize `Client` lazily, check `canUseAppwriteRealtime()` (guarding missing/local endpoints and mixed HTTP/HTTPS contexts), build channel strings with `Channel.tablesdb(...)`, validate every payload with `.safeParse(...)`, and pair WebSockets with `createResilientPoller` and `EventDeduplicator` for venue Wi-Fi disruptions:

```typescript
import { Channel, Client, Realtime } from 'appwrite';
import { VoteBroadcastSchema, type VoteBroadcastPayload } from './schemas';

let clientInstance: Client | null = null;
let realtimeInstance: Realtime | null = null;

export function getAppwriteBrowserClient(): Client {

  if (!clientInstance) {
    clientInstance = new Client()
      .setEndpoint(process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1')
      .setProject(process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID || 'itechtivity-2027');
  }

  return clientInstance;
}

function getAppwriteRealtime(): Realtime {

  if (!realtimeInstance) {
    realtimeInstance = new Realtime(getAppwriteBrowserClient());
  }

  return realtimeInstance;
}

function canUseAppwriteRealtime(): boolean {

  const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT || '';

  if (
    !endpoint ||
    endpoint.includes('localhost:8080') ||
    (typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      endpoint.startsWith('http://'))
  ) {
    return false;
  }

  return true;
}

export function subscribeToVoteEvents(
  onVoteUpdate: (data: VoteBroadcastPayload) => void
): () => void {

  if (!canUseAppwriteRealtime()) {
    return () => {};
  }

  const databaseId = process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID || 'itech2027-db';
  const tableId = process.env.NEXT_PUBLIC_APPWRITE_VOTES_TABLE_ID || 'votes';
  const channel = Channel.tablesdb(databaseId).table(tableId).row();

  let unsubscribe: (() => void) | null = null;

  void getAppwriteRealtime()
    .subscribe(channel, (response) => {

      if (response.events.some((event) => event.includes('.create') || event.includes('.update'))) {
        const parsed = VoteBroadcastSchema.safeParse(response.payload);
        if (parsed.success) {
          onVoteUpdate(parsed.data);
        } else {
          console.warn('Realtime vote payload schema mismatch:', parsed.error);
        }
      }
    })
    .then((subscription) => {

      unsubscribe = () => {
        void subscription.close();
      };
    })
    .catch((error) => {

      console.warn('Realtime vote subscription fallback active:', error);
    });

  return () => {
    unsubscribe?.();
  };
}
```

Use the matching client helpers in `src/lib/appwrite/client.ts` for other `itech2027-db` streams: `subscribeToBatchEvents`, `subscribeToRegistrationEvents`, `subscribeToCardActivationEvents`, `subscribeToSystemConfigEvents`, `subscribeToAuditEvents`, `createResilientPoller`, and `EventDeduplicator`.
