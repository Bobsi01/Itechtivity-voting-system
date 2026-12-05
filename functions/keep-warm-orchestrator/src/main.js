import { Client, ID, Sites, TablesDB } from 'node-appwrite';

const CORE_DATABASE_ID = process.env.APPWRITE_CORE_DATABASE_ID || 'itech2027-core';
const EVENT_CONFIG_TABLE_ID = 'event_config';
const AUDIT_LOGS_TABLE_ID = 'audit_logs';
const SITE_ID = process.env.APPWRITE_SITE_ID || 'itechtivity-2027-site';

function createAppwriteClients() {

  const endpoint =
    process.env.APPWRITE_ENDPOINT ||
    process.env.APPWRITE_FUNCTION_API_ENDPOINT ||
    'https://sgp.cloud.appwrite.io/v1';
  const projectId =
    process.env.APPWRITE_PROJECT_ID ||
    process.env.APPWRITE_FUNCTION_PROJECT_ID ||
    'itechtivity-2027';
  const apiKey = process.env.APPWRITE_API_KEY || '';

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  return {
    tablesDB: new TablesDB(client),
    sites: new Sites(client),
  };
}

async function ensureSiteRuntimeSpec(sites, siteId, targetSpec) {

  const site = await sites.get({ siteId });
  if (site.runtimeSpecification === targetSpec) {
    return site.runtimeSpecification;
  }

  const updated = await sites.update({
    siteId,
    name: site.name,
    framework: site.framework,
    runtimeSpecification: targetSpec,
  });

  return updated.runtimeSpecification || targetSpec;
}

export default async ({ res, log, error }) => {

  if (!process.env.APPWRITE_API_KEY) {
    error('Missing APPWRITE_API_KEY environment variable.');
    return res.json({ status: 'error', error: 'MISSING_APPWRITE_API_KEY' }, 500);
  }

  const { tablesDB, sites } = createAppwriteClients();

  try {
    const config = await tablesDB.getRow({
      databaseId: CORE_DATABASE_ID,
      tableId: EVENT_CONFIG_TABLE_ID,
      rowId: 'singleton',
    });

    if (config.keepWarmEnabled !== true) {
      return res.json({ status: 'idle' });
    }

    const activeSpec = config.keepWarmActiveSpec || 's-4vcpu-4gb';
    const idleSpec = config.keepWarmIdleSpec || 's-0.5vcpu-512mb';
    const expiresAtMs = config.keepWarmExpiresAt ? Date.parse(config.keepWarmExpiresAt) : NaN;

    if (Number.isFinite(expiresAtMs) && Date.now() >= expiresAtMs) {
      const scaledSpec = await ensureSiteRuntimeSpec(sites, SITE_ID, idleSpec);

      await tablesDB.updateRow({
        databaseId: CORE_DATABASE_ID,
        tableId: EVENT_CONFIG_TABLE_ID,
        rowId: 'singleton',
        data: {
          keepWarmEnabled: false,
          keepWarmExpiresAt: null,
        },
      });

      await tablesDB.createRow({
        databaseId: CORE_DATABASE_ID,
        tableId: AUDIT_LOGS_TABLE_ID,
        rowId: ID.unique(),
        data: {
          userId: null,
          actorName: 'Keep-Warm Orchestrator',
          actorEmail: null,
          actorRole: 'SYSTEM',
          action: 'EVENT_COMPUTE_AUTO_SCALED_DOWN',
          resource: 'EventConfig',
          summary: `Auto-scaled compute down to ${scaledSpec} after Event Performance Mode expiration.`,
          details: JSON.stringify({
            siteId: SITE_ID,
            targetSpec: scaledSpec,
            expiredAt: config.keepWarmExpiresAt,
          }),
          ipAddress: null,
        },
      });

      log(`Auto-scaled site ${SITE_ID} down to ${scaledSpec}.`);
      return res.json({ status: 'auto_scaled_down', runtimeSpecification: scaledSpec });
    }

    const ensuredSpec = await ensureSiteRuntimeSpec(sites, SITE_ID, activeSpec);

    const siteUrl = process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '';
    const keepWarmSecret = process.env.KEEP_WARM_SECRET || '';

    if (!siteUrl || !keepWarmSecret) {
      error('Missing SITE_URL or KEEP_WARM_SECRET environment variable for warm ping.');
      return res.json(
        {
          status: 'config_incomplete',
          runtimeSpecification: ensuredSpec,
          error: 'MISSING_WARM_PING_CONFIG',
        },
        500
      );
    }

    const targetUrl = `${siteUrl.replace(/\/+$/, '')}/api/health/warm`;
    const startedAt = Date.now();
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        'X-Keep-Warm-Secret': keepWarmSecret,
      },
      signal: AbortSignal.timeout(10000),
    });

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const pingedAt = new Date().toISOString();

    if (!response.ok) {
      error(`Warm ping failed with HTTP ${response.status}.`);
      return res.json(
        {
          status: 'ping_failed',
          httpStatus: response.status,
          latencyMs,
          runtimeSpecification: ensuredSpec,
        },
        502
      );
    }

    await tablesDB.updateRow({
      databaseId: CORE_DATABASE_ID,
      tableId: EVENT_CONFIG_TABLE_ID,
      rowId: 'singleton',
      data: {
        keepWarmLastPingAt: pingedAt,
        keepWarmLastLatencyMs: latencyMs,
      },
    });

    log(`Warm ping succeeded (${latencyMs}ms) on ${ensuredSpec}.`);
    return res.json({
      status: 'warmed',
      pingedAt,
      latencyMs,
      runtimeSpecification: ensuredSpec,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown orchestrator error';
    error(`Keep-warm orchestrator failure: ${message}`);
    return res.json({ status: 'error', error: 'KEEP_WARM_ORCHESTRATOR_FAILED' }, 500);
  }
};
