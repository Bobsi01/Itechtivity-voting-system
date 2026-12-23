import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import { z } from 'zod';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  type BoothRow,
} from '@/lib/db/tablesdb';
import { readBoundedJson, RequestBodyError } from '@/lib/security/request-body';
import { getCurrentUser, type SessionPayload } from '@/lib/auth/session';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { invalidateReferenceData } from '@/lib/cache/reference-data';
import { getClientIp } from '@/lib/security/rate-limiter';
import { BoothImageUrlSchema } from '@/lib/booths/image-url';

const ExhibitorBoothUpdateSchema = z.object({
  projectTitle: z
    .string()
    .trim()
    .min(2, 'Project title must be at least 2 characters.')
    .max(160, 'Project title cannot exceed 160 characters.')
    .optional(),
  description: z
    .string()
    .trim()
    .max(1000, 'Description cannot exceed 1000 characters.')
    .nullable()
    .optional(),
  websiteUrl: z
    .union([
      z
        .string()
        .trim()
        .url('Website must be a valid URL starting with http:// or https://.')
        .max(500)
        // z.url() accepts any scheme, including javascript:, so pin it to web links.
        .refine((value) => /^https?:\/\//i.test(value), 'Website must start with http:// or https://.'),
      z.literal(''),
    ], { error: 'Website must be a full address starting with http:// or https://.' })
    .nullable()
    .optional(),
  logoUrl: BoothImageUrlSchema.nullable().optional(),
  coverUrl: BoothImageUrlSchema.nullable().optional(),
  teamMembers: z
    .string()
    .trim()
    .max(300, 'Team members list cannot exceed 300 characters.')
    .nullable()
    .optional(),
});

const FIELD_LABELS: Record<string, string> = {
  projectTitle: 'project title',
  description: 'description',
  websiteUrl: 'website',
  logoUrl: 'logo image',
  coverUrl: 'cover image',
  teamMembers: 'team members',
};

function describeInvalidField(error: z.ZodError): string {

  const issue = error.issues[0];
  const label = FIELD_LABELS[String(issue?.path[0])];
  if (!issue || !label) return 'Check the booth details and try again.';

  // Zod's own wording for a wrong value type is not meant for readers.
  return issue.code === 'invalid_type' ? `Check the ${label} field.` : `Check the ${label} field. ${issue.message}`;
}

function formatBoothResponse(booth: BoothRow) {

  return {
    id: booth.$id,
    code: booth.code,
    projectTitle: booth.projectTitle,
    description: booth.description,
    websiteUrl: booth.websiteUrl,
    coverUrl: booth.coverUrl,
    mapSlot: booth.mapSlot,
    capstoneCategory: booth.capstoneCategory,
    programCode: booth.programCode,
    teamMembers: booth.teamMembers,
    tableNumber: booth.tableNumber,
    logoUrl: booth.logoUrl,
    createdAt: booth.$createdAt,
    updatedAt: booth.$updatedAt,
  };
}

async function resolveTargetBoothId(session: SessionPayload): Promise<string | null> {

  if (session.boothId) {
    return session.boothId;
  }

  if (session.role === 'ADMIN') {
    const tablesDB = getTablesDB();
    const firstBoothResult = await tablesDB.listRows<BoothRow>({
      total: false,
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.BOOTHS,
      queries: [Query.orderAsc('code'), Query.limit(1)],
    });
    return firstBoothResult.rows[0]?.$id ?? null;
  }

  return null;
}

export async function GET() {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  if (session.role !== 'EXHIBITOR' && session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  const targetBoothId = await resolveTargetBoothId(session);
  if (!targetBoothId) {
    return NextResponse.json(
      { success: false, error: 'NO_BOOTH_ASSIGNED', message: 'No booth is assigned to this account.' },
      { status: 400 }
    );
  }

  const tablesDB = getTablesDB();
  let booth: BoothRow;
  try {
    booth = await tablesDB.getRow<BoothRow>({
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.BOOTHS,
      rowId: targetBoothId,
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json(
        { success: false, error: 'BOOTH_NOT_FOUND', message: 'Assigned booth record not found.' },
        { status: 404 }
      );
    }
    throw error;
  }

  return NextResponse.json({
    success: true,
    booth: formatBoothResponse(booth),
  });
}

export async function PATCH(request: Request) {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json({ success: false, error: 'UNAUTHENTICATED' }, { status: 401 });
  }

  if (session.role !== 'EXHIBITOR' && session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'FORBIDDEN_ROLE' }, { status: 403 });
  }

  // Zero-trust BOLA defense: Derive target booth strictly from verified session
  const targetBoothId = await resolveTargetBoothId(session);
  if (!targetBoothId) {
    return NextResponse.json(
      { success: false, error: 'NO_BOOTH_ASSIGNED', message: 'No booth is assigned to this exhibitor account.' },
      { status: 400 }
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await readBoundedJson(request, 5 * 1024 * 1024);
  } catch (error) {
    return NextResponse.json(
      { success: false, error: 'INVALID_JSON', message: 'Malformed JSON payload.' },
      { status: error instanceof RequestBodyError ? error.status : 400 }
    );
  }

  const parseResult = ExhibitorBoothUpdateSchema.safeParse(rawJson);
  if (!parseResult.success) {
    return NextResponse.json(
      {
        success: false,
        error: 'VALIDATION_ERROR',
        message: describeInvalidField(parseResult.error),
        details: parseResult.error.flatten(),
      },
      { status: 400 }
    );
  }

  const validated = parseResult.data;
  const updateData: Partial<
    Pick<
      BoothRow,
      'projectTitle' | 'description' | 'websiteUrl' | 'logoUrl' | 'coverUrl' | 'teamMembers'
    >
  > = {};

  if (validated.projectTitle !== undefined) {
    updateData.projectTitle = validated.projectTitle;
  }

  if (validated.description !== undefined) {
    updateData.description = validated.description === '' ? null : validated.description;
  }

  if (validated.websiteUrl !== undefined) {
    updateData.websiteUrl = validated.websiteUrl === '' ? null : validated.websiteUrl;
  }

  if (validated.logoUrl !== undefined) {
    updateData.logoUrl = validated.logoUrl === '' ? null : validated.logoUrl;
  }

  if (validated.coverUrl !== undefined) {
    updateData.coverUrl = validated.coverUrl === '' ? null : validated.coverUrl;
  }

  if (validated.teamMembers !== undefined) {
    updateData.teamMembers = validated.teamMembers === '' ? null : validated.teamMembers;
  }

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json(
      { success: false, error: 'NO_CHANGES_PROVIDED', message: 'No valid editable fields were provided.' },
      { status: 400 }
    );
  }

  try {
    const tablesDB = getTablesDB();
    const updatedBooth = await tablesDB.updateRow<BoothRow>({
      databaseId: getCoreDatabaseId(),
      tableId: CORE_TABLES.BOOTHS,
      rowId: targetBoothId,
      data: updateData,
    });

    const clientIp = getClientIp(request);
    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'EXHIBITOR_BOOTH_UPDATE',
      resource: 'BOOTHS',
      summary: createHumanReadableSummary('EXHIBITOR_BOOTH_UPDATE', {
        actorName: session.fullName,
        actorRole: session.role,
        actorEmail: session.email,
        boothCode: updatedBooth.code,
        projectTitle: updatedBooth.projectTitle,
        details: `Updated fields: ${Object.keys(updateData).join(', ')}`,
      }),
      details: {
        boothId: updatedBooth.$id,
        boothCode: updatedBooth.code,
        updatedFields: Object.keys(updateData),
        clientIp,
      },
      ipAddress: clientIp,
    });

    invalidateReferenceData();

    return NextResponse.json({
      success: true,
      booth: formatBoothResponse(updatedBooth),
    });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json(
        { success: false, error: 'BOOTH_NOT_FOUND', message: 'Assigned booth record not found.' },
        { status: 404 }
      );
    }
    console.error('Failed to update exhibitor booth:', error);
    return NextResponse.json(
      { success: false, error: 'UPDATE_FAILED', message: 'Database error occurred while updating booth.' },
      { status: 500 }
    );
  }
}
