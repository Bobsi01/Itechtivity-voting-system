import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  type EventConfigRow,
} from '@/lib/db/tablesdb';

function verifyKeepWarmSecret(providedSecret: string | null): boolean {

  const expectedSecret = process.env.KEEP_WARM_SECRET;
  if (!expectedSecret || !providedSecret) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  const providedBuf = Buffer.from(providedSecret, 'utf8');

  // Guard buffer lengths before calling timingSafeEqual to avoid Node.js TypeError
  if (expectedBuf.byteLength !== providedBuf.byteLength) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export async function GET(request: Request) {

  const providedSecret = request.headers.get('x-keep-warm-secret');
  if (!verifyKeepWarmSecret(providedSecret)) {
    return NextResponse.json(
      { ok: false, error: 'UNAUTHORIZED' },
      {
        status: 401,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  }

  try {
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();
    const eventConfig = await tablesDB.getRow<EventConfigRow>({
      databaseId,
      tableId: CORE_TABLES.EVENT_CONFIG,
      rowId: 'singleton',
    });

    const runtimeSpec = eventConfig.keepWarmEnabled
      ? eventConfig.keepWarmActiveSpec || 's-4vcpu-4gb'
      : eventConfig.keepWarmIdleSpec || 's-0.5vcpu-512mb';

    return NextResponse.json(
      {
        ok: true,
        timestamp: new Date().toISOString(),
        keepWarmEnabled: Boolean(eventConfig.keepWarmEnabled),
        runtimeSpec,
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch (error) {
    console.error('[Keep-Warm Health Error]:', error);
    return NextResponse.json(
      { ok: false, error: 'HEALTH_CHECK_FAILED' },
      {
        status: 500,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  }
}
