import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  type AuditLogRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';

const AuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(5).max(100).default(25),
  resource: z.string().max(64).default('ALL'),
  actorRole: z.enum(['ALL', 'ADMIN', 'PRODUCTION', 'REGISTRATION', 'EXHIBITOR', 'SYSTEM']).default('ALL'),
  search: z.string().trim().max(200).default(''),
}).strict();

export async function GET(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json(
      { success: false, error: 'UNAUTHORIZED_ADMIN_ACTION' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const parsedQuery = AuditQuerySchema.safeParse(Object.fromEntries(searchParams));
    if (!parsedQuery.success) {
      return NextResponse.json({ success: false, error: 'INVALID_AUDIT_QUERY' }, { status: 400 });
    }
    const { page, limit, resource, actorRole, search } = parsedQuery.data;

    const filterQueries: string[] = [];

    if (resource !== 'ALL') {
      filterQueries.push(Query.equal('resource', resource));
    }

    if (actorRole !== 'ALL') {
      filterQueries.push(Query.equal('actorRole', actorRole));
    }

    if (search) {
      filterQueries.push(
        Query.or([
          Query.contains('summary', search),
          Query.contains('action', search),
          Query.contains('actorName', search),
          Query.contains('actorEmail', search),
          Query.contains('ipAddress', search),
          Query.contains('details', search),
        ])
      );
    }

    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();
    const startOfDayIso = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();

    const [logsResult, allLogsResult, todayLogsResult] = await Promise.all([
      tablesDB.listRows<AuditLogRow>({
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        queries: [
          ...filterQueries,
          Query.orderDesc('$createdAt'),
          Query.limit(limit),
          Query.offset((page - 1) * limit),
        ],
      }),
      tablesDB.listRows<AuditLogRow>({
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        queries: [Query.limit(1)],
      }),
      tablesDB.listRows<AuditLogRow>({
        databaseId,
        tableId: CORE_TABLES.AUDIT_LOGS,
        queries: [Query.greaterThanEqual('$createdAt', startOfDayIso), Query.limit(1)],
      }),
    ]);

    const totalCount = logsResult.total;
    const totalAllLogs = allLogsResult.total;
    const todayLogs = todayLogsResult.total;

    const formattedLogs = logsResult.rows.map((log) => {
      let parsedDetails: unknown = null;
      if (log.details) {
        try {
          parsedDetails = JSON.parse(log.details);
        } catch {
          // Details string was not JSON formatted, retain raw string representation
          parsedDetails = log.details;
        }
      }

      return {
        id: log.$id,
        action: log.action,
        resource: log.resource,
        summary: log.summary || log.action,
        actorName: log.actorName || 'System',
        actorEmail: log.actorEmail || 'system@itech2027.edu',
        actorRole: log.actorRole || 'SYSTEM',
        ipAddress: log.ipAddress || '127.0.0.1',
        createdAt: log.$createdAt,
        details: parsedDetails,
      };
    });

    return NextResponse.json({
      success: true,
      logs: formattedLogs,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
      },
      stats: {
        totalAllLogs,
        todayLogs,
      },
    });
  } catch (error) {
    console.error('Failed to fetch admin audit logs:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_FETCH_AUDIT_LOGS' },
      { status: 500 }
    );
  }
}
