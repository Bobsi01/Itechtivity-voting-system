import { NextResponse } from 'next/server';
import { ID, Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  isUniqueViolationError,
  listAllRows,
  runTablesDbTransaction,
  type AcademicProgramRow,
} from '@/lib/db/tablesdb';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { getCurrentUser } from '@/lib/auth/session';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { invalidateReferenceData } from '@/lib/cache/reference-data';
import { getClientIp } from '@/lib/security/rate-limiter';

const PROGRAM_ID_REGEX = /^[a-zA-Z0-9_.-]{1,64}$/;

const CreateProgramSchema = z.object({
  code: z.string().trim().min(2).max(15).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(100),
  order: z.number().int().optional().default(0),
});

const UpdateProgramSchema = z.object({
  id: z.string().trim().regex(PROGRAM_ID_REGEX),
  code: z.string().trim().min(2).max(15).transform((s) => s.toUpperCase()).optional(),
  name: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
  order: z.number().int().optional(),
});

function formatProgramRow(row: AcademicProgramRow) {

  return {
    id: row.$id,
    code: row.code,
    name: row.name,
    isActive: row.isActive,
    order: row.order,
    createdAt: row.$createdAt,
    updatedAt: row.$updatedAt,
  };
}

const normalizeName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The desk picks a program by name, so two rows with one name cannot be told apart there. */
async function isProgramNameTaken(name: string, ownId?: string): Promise<boolean> {

  const programs = await listAllRows<AcademicProgramRow>(CORE_TABLES.ACADEMIC_PROGRAMS);
  const wanted = normalizeName(name);
  return programs.some((program) => program.$id !== ownId && normalizeName(program.name) === wanted);
}

function refuseDuplicateName(): NextResponse {

  return NextResponse.json({ success: false, error: 'PROGRAM_NAME_ALREADY_EXISTS' }, { status: 400 });
}

export async function GET() {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const programs = await listAllRows<AcademicProgramRow>(
      CORE_TABLES.ACADEMIC_PROGRAMS,
      [Query.orderAsc('order'), Query.orderAsc('code')]
    );

    return NextResponse.json({
      success: true,
      programs: programs.map(formatProgramRow),
    });
  } catch (error) {
    console.error('Failed to fetch admin programs:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_FETCH_PROGRAMS' }, { status: 500 });
  }
}

export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const body = await readBoundedJson(request, 2048);
    const parsed = CreateProgramSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { code, name, order } = parsed.data;
    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();

    const existingResult = await tablesDB.listRows<AcademicProgramRow>({
      total: false,
      databaseId,
      tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
      queries: [Query.equal('code', code), Query.limit(1)],
    });

    if (existingResult.rows.length > 0) {
      return NextResponse.json(
        { success: false, error: 'PROGRAM_CODE_ALREADY_EXISTS' },
        { status: 400 }
      );
    }

    const programId = ID.unique();
    const isStored = await runTablesDbTransaction(async (tx) => {

      if (await isProgramNameTaken(name)) return false;

      await tx.tablesDB.createRow<AcademicProgramRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
        rowId: programId,
        data: {
          code,
          name,
          order,
          isActive: true,
        },
        transactionId: tx.transactionId,
      });
      return true;
    });
    if (!isStored) {
      return refuseDuplicateName();
    }

    const created = await tablesDB.getRow<AcademicProgramRow>({
      databaseId,
      tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
      rowId: programId,
    });

    const clientIp = getClientIp(request);
    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'ADMIN_PROGRAM_UPSERT',
      resource: 'PROGRAMS',
      summary: createHumanReadableSummary('ADMIN_PROGRAM_UPSERT', {
        actorName: session.fullName,
        actorRole: session.role,
        details: `Added new academic degree program ${code} (${name})`,
      }),
      details: { programId: created.$id, code, name, order },
      ipAddress: clientIp,
    });

    invalidateReferenceData();

    return NextResponse.json({
      success: true,
      program: formatProgramRow(created),
    });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (isUniqueViolationError(error)) {
      return NextResponse.json(
        { success: false, error: 'PROGRAM_CODE_ALREADY_EXISTS' },
        { status: 400 }
      );
    }
    console.error('Failed to create program:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_CREATE_PROGRAM' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const body = await readBoundedJson(request, 2048);
    const parsed = UpdateProgramSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { id, code, name, isActive, order } = parsed.data;
    const updateData: Partial<Pick<AcademicProgramRow, 'code' | 'name' | 'isActive' | 'order'>> = {};

    if (code !== undefined) {
      updateData.code = code;
    }
    if (name !== undefined) {
      updateData.name = name;
    }
    if (isActive !== undefined) {
      updateData.isActive = isActive;
    }
    if (order !== undefined) {
      updateData.order = order;
    }

    const tablesDB = getTablesDB();
    const databaseId = getCoreDatabaseId();
    const isStored = await runTablesDbTransaction(async (tx) => {

      if (name !== undefined && await isProgramNameTaken(name, id)) return false;

      await tx.tablesDB.updateRow<AcademicProgramRow>({
        databaseId: tx.databaseId,
        tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
        rowId: id,
        data: updateData,
        transactionId: tx.transactionId,
      });
      return true;
    });
    if (!isStored) {
      return refuseDuplicateName();
    }

    const updated = await tablesDB.getRow<AcademicProgramRow>({
      databaseId,
      tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
      rowId: id,
    });

    const clientIp = getClientIp(request);
    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'ADMIN_PROGRAM_UPSERT',
      resource: 'PROGRAMS',
      summary: createHumanReadableSummary('ADMIN_PROGRAM_UPSERT', {
        actorName: session.fullName,
        actorRole: session.role,
        details: `Updated degree program ${updated.code} (Active: ${updated.isActive})`,
      }),
      details: { programId: updated.$id, code: updated.code, updates: updateData },
      ipAddress: clientIp,
    });

    invalidateReferenceData();

    return NextResponse.json({
      success: true,
      program: formatProgramRow(updated),
    });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    if (isNotFoundError(error)) {
      return NextResponse.json({ success: false, error: 'PROGRAM_NOT_FOUND' }, { status: 404 });
    }
    if (isUniqueViolationError(error)) {
      return NextResponse.json(
        { success: false, error: 'PROGRAM_CODE_ALREADY_EXISTS' },
        { status: 400 }
      );
    }
    console.error('Failed to update program:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_UPDATE_PROGRAM' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const parsedId = z.string().trim().regex(PROGRAM_ID_REGEX).safeParse(id);

    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'INVALID_OR_MISSING_ID' }, { status: 400 });
    }

    const tablesDB = getTablesDB();
    const programRow = {
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.ACADEMIC_PROGRAMS,
      rowId: parsedId.data,
    };
    // Read first: after the delete nothing else can tell the audit entry which program it was
    const { code, name } = await tablesDB.getRow<AcademicProgramRow>(programRow);
    await tablesDB.deleteRow(programRow);

    const clientIp = getClientIp(request);
    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'ADMIN_PROGRAM_UPSERT',
      resource: 'PROGRAMS',
      summary: createHumanReadableSummary('ADMIN_PROGRAM_UPSERT', {
        actorName: session.fullName,
        actorRole: session.role,
        details: `Deleted academic degree program ${code} (${name})`,
      }),
      details: { programId: parsedId.data, code, name, deleted: true },
      ipAddress: clientIp,
    });

    invalidateReferenceData();

    return NextResponse.json({
      success: true,
      message: 'PROGRAM_DELETED',
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json({ success: false, error: 'PROGRAM_NOT_FOUND' }, { status: 404 });
    }
    console.error('Failed to delete program:', error);
    return NextResponse.json({ success: false, error: 'FAILED_TO_DELETE_PROGRAM' }, { status: 500 });
  }
}
