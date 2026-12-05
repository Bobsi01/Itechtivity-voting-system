import { NextResponse } from 'next/server';
import { AppwriteException, Client, Framework, Sites } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  type EventConfigRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';
import { recordAuditLog } from '@/lib/audit/log';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { getClientIp } from '@/lib/security/rate-limiter';

const KeepWarmActionSchema = z.object({
  action: z.enum(['enable', 'extend', 'disable']),
  durationHours: z.number().int().min(1).max(14).optional(),
});

function getAppwriteSiteId(): string {

  return process.env.APPWRITE_SITE_ID || 'itechtivity-2027-site';
}

function getSitesClient(): Sites {

  const endpoint = process.env.APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1';
  const projectId = process.env.APPWRITE_PROJECT_ID || 'itechtivity-2027';
  const apiKey = process.env.APPWRITE_API_KEY || '';

  const client = new Client()
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  return new Sites(client);
}

function resolveSiteFramework(frameworkValue: string): Framework {

  const matched = Object.values(Framework).find((entry) => entry === frameworkValue);
  return matched ?? Framework.Nextjs;
}

function extractAppwriteErrorMessage(error: unknown): string {

  if (error instanceof AppwriteException) {
    return error.message || `Appwrite error (${error.code})`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Failed to communicate with Appwrite Sites API';
}

async function performImmediateWarmPing(requestUrl: string): Promise<{
  pingedAt: string;
  latencyMs: number;
} | null> {

  const secret = process.env.KEEP_WARM_SECRET;
  if (!secret) {
    return null;
  }

  const baseUrl =
    process.env.SITE_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    new URL(requestUrl).origin;

  if (!baseUrl) {
    return null;
  }

  const targetUrl = `${baseUrl.replace(/\/+$/, '')}/api/health/warm`;
  const startedAt = Date.now();

  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        'X-Keep-Warm-Secret': secret,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      return null;
    }

    return {
      pingedAt: new Date().toISOString(),
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch (error) {
    console.warn('[Keep-Warm Immediate Ping Warning]:', error);
    return null;
  }
}

export async function GET() {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();
    const config = await tablesDB.getRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: 'singleton',
    });

    let liveRuntimeSpecification: string | null = null;
    let siteScopeError: string | null = null;

    try {
      const sites = getSitesClient();
      const site = await sites.get({ siteId: getAppwriteSiteId() });
      liveRuntimeSpecification = site.runtimeSpecification || null;
    } catch (error) {
      siteScopeError = extractAppwriteErrorMessage(error);
    }

    return NextResponse.json({
      success: true,
      keepWarmEnabled: Boolean(config.keepWarmEnabled),
      keepWarmActiveSpec: config.keepWarmActiveSpec || 's-4vcpu-4gb',
      keepWarmIdleSpec: config.keepWarmIdleSpec || 's-0.5vcpu-512mb',
      keepWarmExpiresAt: config.keepWarmExpiresAt ?? null,
      keepWarmLastPingAt: config.keepWarmLastPingAt ?? null,
      keepWarmLastLatencyMs: config.keepWarmLastLatencyMs ?? null,
      liveRuntimeSpecification,
      siteScopeError,
    });
  } catch (error) {
    console.error('[Keep-Warm Admin GET Error]:', error);
    return NextResponse.json(
      { success: false, error: 'KEEP_WARM_STATE_UNAVAILABLE' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const body = await readBoundedJson(request, 2048);
    const parsed = KeepWarmActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'INVALID_KEEP_WARM_INPUT' },
        { status: 400 }
      );
    }

    const { action, durationHours } = parsed.data;
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    const currentConfig = await tablesDB.getRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: 'singleton',
    });

    const activeSpec = currentConfig.keepWarmActiveSpec || 's-4vcpu-4gb';
    const idleSpec = currentConfig.keepWarmIdleSpec || 's-0.5vcpu-512mb';
    const targetSpec = action === 'disable' ? idleSpec : activeSpec;

    const sites = getSitesClient();
    const siteId = getAppwriteSiteId();

    let updatedSiteSpec = targetSpec;
    try {
      const site = await sites.get({ siteId });
      const updatedSite = await sites.update({
        siteId,
        name: site.name,
        framework: resolveSiteFramework(site.framework),
        runtimeSpecification: targetSpec,
      });
      updatedSiteSpec = updatedSite.runtimeSpecification || targetSpec;
    } catch (error) {
      const message = extractAppwriteErrorMessage(error);
      return NextResponse.json(
        {
          success: false,
          error: 'SITES_UPDATE_FAILED',
          message,
        },
        { status: 502 }
      );
    }

    const nowMs = Date.now();
    let nextEnabled = false;
    let nextExpiresAt: string | null = null;
    let auditAction = 'EVENT_COMPUTE_SCALED_DOWN';
    let auditSummary = `${session.fullName} disabled Event Performance Mode and scaled compute down to ${targetSpec}.`;

    if (action === 'enable') {
      const hours = durationHours ?? 10;
      nextEnabled = true;
      nextExpiresAt = new Date(nowMs + hours * 3600_000).toISOString();
      auditAction = 'EVENT_COMPUTE_SCALED_UP';
      auditSummary = `${session.fullName} enabled Event Performance Mode (${targetSpec}) for ${hours}h.`;
    } else if (action === 'extend') {
      const hours = durationHours ?? 2;
      const existingExpiryMs = currentConfig.keepWarmExpiresAt
        ? Date.parse(currentConfig.keepWarmExpiresAt)
        : NaN;
      const baseMs = Number.isFinite(existingExpiryMs) && existingExpiryMs > nowMs
        ? existingExpiryMs
        : nowMs;

      nextEnabled = true;
      nextExpiresAt = new Date(baseMs + hours * 3600_000).toISOString();
      auditAction = 'EVENT_COMPUTE_EXTENDED';
      auditSummary = `${session.fullName} extended Event Performance Mode by +${hours}h.`;
    }

    let nextLastPingAt = currentConfig.keepWarmLastPingAt ?? null;
    let nextLastLatencyMs = currentConfig.keepWarmLastLatencyMs ?? null;

    if (action === 'enable') {
      const pingResult = await performImmediateWarmPing(request.url);
      if (pingResult) {
        nextLastPingAt = pingResult.pingedAt;
        nextLastLatencyMs = pingResult.latencyMs;
      }
    }

    const updatedConfig = await tablesDB.updateRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: 'singleton',
      data: {
        keepWarmEnabled: nextEnabled,
        keepWarmExpiresAt: nextExpiresAt,
        keepWarmLastPingAt: nextLastPingAt,
        keepWarmLastLatencyMs: nextLastLatencyMs,
      },
    });

    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: auditAction,
      resource: 'EventConfig',
      summary: auditSummary,
      details: {
        action,
        targetSpec: updatedSiteSpec,
        keepWarmExpiresAt: nextExpiresAt,
      },
      ipAddress: getClientIp(request),
    });

    return NextResponse.json({
      success: true,
      keepWarmEnabled: Boolean(updatedConfig.keepWarmEnabled),
      keepWarmActiveSpec: updatedConfig.keepWarmActiveSpec || activeSpec,
      keepWarmIdleSpec: updatedConfig.keepWarmIdleSpec || idleSpec,
      keepWarmExpiresAt: updatedConfig.keepWarmExpiresAt ?? null,
      keepWarmLastPingAt: updatedConfig.keepWarmLastPingAt ?? null,
      keepWarmLastLatencyMs: updatedConfig.keepWarmLastLatencyMs ?? null,
      liveRuntimeSpecification: updatedSiteSpec,
    });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.status }
      );
    }

    console.error('[Keep-Warm Admin POST Error]:', error);
    return NextResponse.json(
      { success: false, error: 'KEEP_WARM_UPDATE_FAILED' },
      { status: 500 }
    );
  }
}
