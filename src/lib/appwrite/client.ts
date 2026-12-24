import { Channel, Client, ImageFormat, Query, Realtime, Storage } from 'appwrite';
import type { RealtimeResponseEvent, RealtimeSubscription } from 'appwrite';
import {
  VoteBroadcastSchema,
  BatchBroadcastSchema,
  RegistrationBroadcastSchema,
  CardBatchActivatedBroadcastSchema,
  SystemConfigBroadcastSchema,
  AuditBroadcastSchema,
  type VoteBroadcastPayload,
  type BatchBroadcastPayload,
  type RegistrationBroadcastPayload,
  type CardBatchActivatedBroadcastPayload,
  type SystemConfigBroadcastPayload,
  type AuditBroadcastPayload,
} from './schemas';

export type {
  VoteBroadcastPayload,
  BatchBroadcastPayload,
  RegistrationBroadcastPayload,
  CardBatchActivatedBroadcastPayload,
  SystemConfigBroadcastPayload,
  AuditBroadcastPayload,
};

const ORIGINAL_CLIENT_SUBSCRIBE = Client.prototype.subscribe;

let clientInstance: Client | null = null;
let realtimeInstance: Realtime | null = null;
let storageInstance: Storage | null = null;

export function getAppwriteBrowserClient(): Client {

  if (!clientInstance) {
    clientInstance = new Client()
      .setEndpoint(process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1')
      .setProject(process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID || 'itechtivity-2027');
  }

  return clientInstance;
}

function getAppwriteRealtimeClient(): Realtime {

  if (!realtimeInstance) {
    realtimeInstance = new Realtime(getAppwriteBrowserClient());
  }

  return realtimeInstance;
}

function getAppwriteStorageClient(): Storage {

  if (!storageInstance) {
    storageInstance = new Storage(getAppwriteBrowserClient());
  }

  return storageInstance;
}

/**
 * Returns an optimized WebP preview URL for booth logos via Appwrite Storage.
 */
export function getBoothLogoPreviewUrl(
  fileId: string,
  options: { width?: number; height?: number; quality?: number } = {}
): string {

  const bucketId = process.env.NEXT_PUBLIC_APPWRITE_BOOTH_LOGOS_BUCKET_ID || 'booth-logos';
  return getAppwriteStorageClient().getFilePreview({
    bucketId,
    fileId,
    width: options.width,
    height: options.height,
    quality: options.quality ?? 85,
    output: ImageFormat.Webp,
  });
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

const APPWRITE_SYSTEM_FIELDS = new Set([
  '$id',
  '$sequence',
  '$createdAt',
  '$updatedAt',
  '$permissions',
  '$databaseId',
  '$collectionId',
  '$tableId',
]);

const UNSUBSCRIBE_DEFER_MS = 150;

type RealtimeListener = (response: RealtimeResponseEvent<unknown>) => void;

interface ChannelSubscription {
  listeners: Set<RealtimeListener>;
  rawUnsubscribe: (() => void) | null;
  pendingCloseTimer: ReturnType<typeof setTimeout> | null;
  subscribeFn: Client['subscribe'];
  closedBeforeReady: boolean;
}

const channelSubscriptions = new Map<string, ChannelSubscription>();

/**
 * Strips Appwrite row/document system metadata fields and null-valued columns from plain objects
 * while preserving all other keys so strict Zod schemas still reject PII.
 */
export function stripAppwriteDocumentMetadata(raw: unknown): unknown {

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw;
  }

  // Shared tables such as system_events return every column, so unused optional columns
  // arrive as null; dropping them lets each event type's strict schema match its own keys.
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!APPWRITE_SYSTEM_FIELDS.has(key) && value !== null) {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

/**
 * Listeners with the same channel and queries share one server subscription. Queries narrow
 * what the server sends, so a booth scanner is not sent every other booth's votes.
 */
function subscribeToChannel(channel: string, listener: RealtimeListener, queries: string[] = []): () => void {

  const client = getAppwriteBrowserClient();
  const subscriptionKey = queries.length > 0 ? `${channel}?${queries.join('&')}` : channel;
  let entry = channelSubscriptions.get(subscriptionKey);

  // Re-establish if Client.prototype.subscribe was swapped (e.g. in tests)
  if (entry && entry.subscribeFn !== client.subscribe) {
    if (entry.pendingCloseTimer !== null) {
      clearTimeout(entry.pendingCloseTimer);
      entry.pendingCloseTimer = null;
    }
    try {
      entry.rawUnsubscribe?.();
    } catch (error) {
      console.warn(`Realtime channel reset error on ${channel}:`, error);
    }
    channelSubscriptions.delete(subscriptionKey);
    entry = undefined;
  }

  if (!entry) {
    const newEntry: ChannelSubscription = {
      listeners: new Set([listener]),
      rawUnsubscribe: null,
      pendingCloseTimer: null,
      subscribeFn: client.subscribe,
      closedBeforeReady: false,
    };
    channelSubscriptions.set(subscriptionKey, newEntry);

    const dispatch = (response: RealtimeResponseEvent<unknown>) => {
      for (const activeListener of Array.from(newEntry.listeners)) {
        activeListener(response);
      }
    };

    if (client.subscribe !== ORIGINAL_CLIENT_SUBSCRIBE) {
      // Preserve synchronous mock subscription path for unit tests
      newEntry.rawUnsubscribe = queries.length > 0
        ? client.subscribe(channel, dispatch, queries)
        : client.subscribe(channel, dispatch);
    } else {
      newEntry.rawUnsubscribe = () => {
        newEntry.closedBeforeReady = true;
      };

      void getAppwriteRealtimeClient()
        .subscribe<unknown>(channel, dispatch, queries.length > 0 ? queries : undefined)
        .then((sub: RealtimeSubscription) => {
          if (newEntry.closedBeforeReady) {
            void sub.close().catch((error: unknown) => {
              console.warn(`Realtime deferred close error on ${channel}:`, error);
            });
            return;
          }

          newEntry.rawUnsubscribe = () => {
            void sub.close().catch((error: unknown) => {
              console.warn(`Realtime close error on ${channel}:`, error);
            });
          };
        })
        .catch((error: unknown) => {
          console.warn(`Realtime subscribe error on ${channel}:`, error);
        });
    }
    entry = newEntry;
  } else {
    if (entry.pendingCloseTimer !== null) {
      clearTimeout(entry.pendingCloseTimer);
      entry.pendingCloseTimer = null;
    }
    entry.listeners.add(listener);
  }

  let isUnsubscribed = false;

  return () => {
    if (isUnsubscribed) {
      return;
    }
    isUnsubscribed = true;

    const currentEntry = channelSubscriptions.get(subscriptionKey);
    if (!currentEntry) {
      return;
    }

    currentEntry.listeners.delete(listener);

    if (currentEntry.listeners.size === 0 && currentEntry.pendingCloseTimer === null) {
      const timer = setTimeout(() => {
        const latestEntry = channelSubscriptions.get(subscriptionKey);
        if (!latestEntry || latestEntry !== currentEntry || latestEntry.listeners.size > 0) {
          return;
        }

        latestEntry.pendingCloseTimer = null;
        channelSubscriptions.delete(subscriptionKey);

        try {
          latestEntry.rawUnsubscribe?.();
        } catch (error) {
          console.warn(`Realtime unsubscribe guard triggered on ${channel}:`, error);
        }
      }, UNSUBSCRIBE_DEFER_MS);

      if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') {
        timer.unref();
      }

      currentEntry.pendingCloseTimer = timer;
    }
  };
}

/**
 * Subscribes to real-time vote updates via Appwrite Realtime WebSocket.
 * Channel: tablesdb.[id].tables.votes.rows
 */
export interface VoteSubscriptionOptions {
  /** Ask the server for this booth's votes only (the scanner). Omit for every booth. */
  boothId?: string;
}

export function subscribeToVoteEvents(
  onVoteUpdate: (data: VoteBroadcastPayload) => void,
  options: VoteSubscriptionOptions = {}
): () => void {

  try {
    if (!canUseAppwriteRealtime()) {
      return () => {};
    }

    const databaseId = process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.NEXT_PUBLIC_APPWRITE_VOTES_TABLE_ID ||
      process.env.NEXT_PUBLIC_APPWRITE_VOTES_COLLECTION_ID ||
      'votes';
    const channel = Channel.tablesdb(databaseId).table(tableId).row().toString();
    const queries = options.boothId ? [Query.equal('boothId', options.boothId)] : [];

    return subscribeToChannel(channel, (response: RealtimeResponseEvent<unknown>) => {
      if (
        response.events.some(
          (event) => event.includes('.create') || event.includes('.update')
        )
      ) {
        const parsed = VoteBroadcastSchema.safeParse(stripAppwriteDocumentMetadata(response.payload));
        if (parsed.success) {
          onVoteUpdate(parsed.data);
        } else {
          console.warn('Realtime vote payload schema mismatch:', parsed.error);
        }
      }
    }, queries);
  } catch (error) {
    console.warn('Realtime vote subscription fallback active:', error);
    return () => {};
  }
}

/**
 * Subscribes to real-time asynchronous PDF batch completion updates via Appwrite Realtime WebSocket.
 * Channel: tablesdb.[id].tables.pdf_batches.rows
 */
export function subscribeToBatchEvents(
  onBatchUpdate: (data: BatchBroadcastPayload) => void
): () => void {

  try {
    if (!canUseAppwriteRealtime()) {
      return () => {};
    }

    const databaseId = process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.NEXT_PUBLIC_APPWRITE_PDF_BATCHES_TABLE_ID ||
      process.env.NEXT_PUBLIC_APPWRITE_PDF_BATCHES_COLLECTION_ID ||
      'pdf_batches';
    const channel = Channel.tablesdb(databaseId).table(tableId).row().toString();

    return subscribeToChannel(channel, (response: RealtimeResponseEvent<unknown>) => {
      if (
        response.events.some(
          (event) => event.includes('.create') || event.includes('.update')
        )
      ) {
        const parsed = BatchBroadcastSchema.safeParse(stripAppwriteDocumentMetadata(response.payload));
        if (parsed.success) {
          onBatchUpdate(parsed.data);
        } else {
          console.warn('Realtime batch payload schema mismatch:', parsed.error);
        }
      }
    });
  } catch (error) {
    console.warn('Realtime batch subscription fallback active:', error);
    return () => {};
  }
}

/**
 * Shared helper for subscribing to system_events table with strict Zod validation.
 */
function subscribeToSystemEvents<T>(
  expectedEventType: string,
  parsePayload: (raw: unknown) => { success: true; data: T } | { success: false; error: unknown },
  onUpdate: (data: T) => void
): () => void {

  try {
    if (!canUseAppwriteRealtime()) {
      return () => {};
    }

    const databaseId = process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID || 'itech2027-db';
    const tableId =
      process.env.NEXT_PUBLIC_APPWRITE_SYSTEM_EVENTS_TABLE_ID ||
      process.env.NEXT_PUBLIC_APPWRITE_SYSTEM_EVENTS_COLLECTION_ID ||
      'system_events';
    const channel = Channel.tablesdb(databaseId).table(tableId).row().toString();

    return subscribeToChannel(channel, (response: RealtimeResponseEvent<unknown>) => {
      if (
        response.events.some(
          (event) => event.includes('.create') || event.includes('.update')
        )
      ) {
        const payload = response.payload as Record<string, unknown> | null;
        const isTargetOrMalformed = !payload || !payload.eventType || payload.eventType === expectedEventType;

        if (isTargetOrMalformed) {
          const parsed = parsePayload(stripAppwriteDocumentMetadata(response.payload));
          if (parsed.success) {
            onUpdate(parsed.data);
          } else {
            console.warn(`Realtime ${expectedEventType} payload schema mismatch:`, parsed.error);
          }
        }
      }
    });
  } catch (error) {
    console.warn(`Realtime ${expectedEventType} subscription fallback active:`, error);
    return () => {};
  }
}

/**
 * Subscribes to real-time registration transaction events via Appwrite Realtime WebSocket.
 * Channel: tablesdb.[id].tables.system_events.rows
 */
export function subscribeToRegistrationEvents(
  onRegistrationUpdate: (payload: RegistrationBroadcastPayload) => void
): () => void {

  return subscribeToSystemEvents(
    'REGISTRATION_EVENT',
    (raw) => RegistrationBroadcastSchema.safeParse(raw),
    onRegistrationUpdate
  );
}

/**
 * Subscribes to real-time card activation events via Appwrite Realtime WebSocket.
 * Channel: tablesdb.[id].tables.system_events.rows
 */
export function subscribeToCardActivationEvents(
  onCardUpdate: (payload: CardBatchActivatedBroadcastPayload) => void
): () => void {

  return subscribeToSystemEvents(
    'CARD_BATCH_ACTIVATED',
    (raw) => CardBatchActivatedBroadcastSchema.safeParse(raw),
    onCardUpdate
  );
}

/**
 * Subscribes to real-time system configuration and voting freeze events via Appwrite Realtime WebSocket.
 * Channel: tablesdb.[id].tables.system_events.rows
 */
export function subscribeToSystemConfigEvents(
  onConfigUpdate: (payload: SystemConfigBroadcastPayload) => void
): () => void {

  return subscribeToSystemEvents(
    'SYSTEM_CONFIG_EVENT',
    (raw) => SystemConfigBroadcastSchema.safeParse(raw),
    onConfigUpdate
  );
}

/**
 * Subscribes to real-time administrative audit log notification events via Appwrite Realtime WebSocket.
 * Channel: tablesdb.[id].tables.system_events.rows
 */
export function subscribeToAuditEvents(
  onAuditUpdate: (payload: AuditBroadcastPayload) => void
): () => void {

  return subscribeToSystemEvents(
    'AUDIT_EVENT',
    (raw) => AuditBroadcastSchema.safeParse(raw),
    onAuditUpdate
  );
}

/**
 * Fires when an admin voids or restores a card, which changes vote totals without a vote event.
 * It reuses the audit signal, so nothing new is published.
 */
export function subscribeToCardStatusEvents(onCardStatusChange: () => void): () => void {

  return subscribeToAuditEvents((payload) => {
    if (payload.action === 'ADMIN_VOID_CARD' || payload.action === 'ADMIN_RESTORE_CARD') {
      onCardStatusChange();
    }
  });
}

export interface ResilientPollerOptions {
  initialIntervalMs?: number;
  maxIntervalMs?: number;
  backoffFactor?: number;
}

export interface ResilientPoller {
  start: () => void;
  stop: () => void;
  reset: () => void;
}

/**
 * Creates an exponential backoff poller scaling from initialIntervalMs (default 5000ms)
 * to maxIntervalMs (default 30000ms) for high resilience during exhibition Wi-Fi disruptions.
 */
export function createResilientPoller(
  pollFn: () => Promise<void> | void,
  options: ResilientPollerOptions = {}
): ResilientPoller {

  const initialInterval = options.initialIntervalMs ?? 5000;
  const maxInterval = options.maxIntervalMs ?? 30000;
  const backoffFactor = options.backoffFactor ?? 1.5;

  let currentInterval = initialInterval;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let isRunning = false;

  const scheduleNext = () => {
    if (!isRunning) return;

    // A reset() during an in-flight poll already armed a timer; clearing it here keeps exactly one chain alive.
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }

    timerId = setTimeout(async () => {
      if (!isRunning) return;

      try {
        await pollFn();
      } catch (error) {
        console.warn('Resilient poller execution error:', error);
      }

      currentInterval = Math.min(Math.round(currentInterval * backoffFactor), maxInterval);
      scheduleNext();
    }, currentInterval);
  };

  return {
    start: () => {
      if (isRunning) return;
      isRunning = true;
      currentInterval = initialInterval;
      scheduleNext();
    },
    stop: () => {
      isRunning = false;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    },
    reset: () => {
      currentInterval = initialInterval;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (isRunning) {
        scheduleNext();
      }
    },
  };
}

export interface TrailingThrottle {
  schedule: () => void;
  cancel: () => void;
}

/**
 * Coalesces bursts of refresh requests: the first request runs at once, any further requests
 * inside intervalMs collapse into one run when the window ends, and a run never starts while
 * the previous one is still pending. At peak, every vote in the venue reaches every staff
 * screen through Realtime, so without this each vote triggered its own refetch.
 */
export function createTrailingThrottle(
  task: () => Promise<void> | void,
  intervalMs: number
): TrailingThrottle {

  let windowTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let isWaitingForFlight = false;
  let isPending = false;
  let isCancelled = false;

  const startRun = () => {
    isPending = false;
    let result: Promise<void> | void;
    try {
      result = task();
    } catch (error) {
      console.warn('Throttled refresh failed:', error);
      result = undefined;
    }
    inFlight = Promise.resolve(result)
      .catch((error: unknown) => {
        console.warn('Throttled refresh failed:', error);
      })
      .finally(() => {
        inFlight = null;
      });
    windowTimer = setTimeout(handleWindowEnd, intervalMs);
  };

  const waitForFlight = () => {
    if (isWaitingForFlight || !inFlight) return;
    isWaitingForFlight = true;
    void inFlight.then(() => {
      isWaitingForFlight = false;
      if (!isCancelled && isPending && windowTimer === null) {
        startRun();
      }
    });
  };

  function handleWindowEnd() {

    windowTimer = null;
    if (isCancelled || !isPending) return;
    if (inFlight) {
      waitForFlight();
      return;
    }
    startRun();
  }

  return {
    schedule: () => {
      if (isCancelled) return;
      isPending = true;
      if (windowTimer !== null) return;
      if (inFlight) {
        waitForFlight();
        return;
      }
      startRun();
    },
    cancel: () => {
      isCancelled = true;
      if (windowTimer !== null) {
        clearTimeout(windowTimer);
        windowTimer = null;
      }
    },
  };
}

/**
 * Event deduplication helper to guard against duplicate transaction or event processing
 * when receiving redundant WebSocket and polling deliveries.
 */
export class EventDeduplicator {

  private seenIds: Map<string, number> = new Map();
  private maxEntries: number;
  private ttlMs: number;

  constructor(maxEntries = 1000, ttlMs = 60000) {

    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  public shouldProcess(id: string): boolean {

    const now = Date.now();
    this.prune(now);

    if (this.seenIds.has(id)) {
      return false;
    }

    this.seenIds.set(id, now);
    if (this.seenIds.size > this.maxEntries) {
      const oldestKey = this.seenIds.keys().next().value;
      if (oldestKey) {
        this.seenIds.delete(oldestKey);
      }
    }

    return true;
  }

  public has(id: string): boolean {

    return this.seenIds.has(id);
  }

  public add(id: string): void {

    this.shouldProcess(id);
  }

  public clear(): void {

    this.seenIds.clear();
  }

  private prune(now: number): void {

    for (const [key, timestamp] of this.seenIds.entries()) {
      if (now - timestamp > this.ttlMs) {
        this.seenIds.delete(key);
      } else {
        break;
      }
    }
  }
}

export function createEventDeduplicator(maxEntries = 1000, ttlMs = 60000): EventDeduplicator {

  return new EventDeduplicator(maxEntries, ttlMs);
}
