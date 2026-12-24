import { NextResponse } from 'next/server';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getCurrentUser } from '@/lib/auth/session';
import { uploadBoothLogoToAppwrite } from '@/lib/appwrite/server';
import { recordAuditLog, createHumanReadableSummary } from '@/lib/audit/log';
import { detectPrintableImage, LOGO_FORMAT_MESSAGE } from '@/lib/booths/image-signature';
import { readBoundedBytes, RequestBodyError } from '@/lib/security/request-body';
import { getClientIp } from '@/lib/security/rate-limiter';

const MAX_FILE_SIZE = 3 * 1024 * 1024; // 3 MB
// Multipart boundaries and part headers come on top of the file itself
const MAX_BODY_SIZE = MAX_FILE_SIZE + 16 * 1024;

function refuse(status: number, error: string, message: string): NextResponse {

  return NextResponse.json({ success: false, error, message }, { status });
}

async function readUploadedFile(request: Request): Promise<File | null> {

  const body = await readBoundedBytes(request, MAX_BODY_SIZE);
  try {
    const formData = await new Response(new Uint8Array(body), {
      headers: { 'content-type': request.headers.get('content-type') ?? '' },
    }).formData();
    const file = formData.get('file');
    return file instanceof File ? file : null;
  } catch {
    return null;
  }
}

/** Returns the address the logo can be read from, or null when it could not be stored. */
async function storeLogo(buffer: Buffer, fileName: string): Promise<{ url: string; isLocal: boolean } | null> {

  try {
    const stored = await uploadBoothLogoToAppwrite(buffer, fileName);
    if (stored) return { url: stored.previewUrl, isLocal: false };

    // A deployed container's disk is replaced on every release, so only local development writes to it
    if (process.env.NODE_ENV === 'production') return null;

    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'booths');
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, fileName), buffer);
    return { url: `/uploads/booths/${fileName}`, isLocal: true };
  } catch (error) {
    console.warn('Booth logo could not be stored:', error);
    return null;
  }
}

export async function POST(request: Request) {

  const session = await getCurrentUser();
  if (!session || session.role !== 'ADMIN') {
    return NextResponse.json({ success: false, error: 'UNAUTHORIZED' }, { status: 403 });
  }

  try {
    const file = await readUploadedFile(request);

    if (!file) {
      return refuse(400, 'NO_FILE_PROVIDED', 'A valid image file is required.');
    }

    if (file.size > MAX_FILE_SIZE) {
      return refuse(400, 'FILE_TOO_LARGE', 'Maximum file size is 3MB.');
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const mimeType = detectPrintableImage(buffer);
    if (!mimeType) {
      return refuse(400, 'INVALID_FILE_TYPE', LOGO_FORMAT_MESSAGE);
    }

    const extension = mimeType === 'image/png' ? '.png' : '.jpg';
    const sanitizedFileName = `booth-logo-${Date.now()}-${crypto.randomBytes(8).toString('hex')}${extension}`;

    const stored = await storeLogo(buffer, sanitizedFileName);
    if (!stored) {
      return refuse(502, 'LOGO_STORAGE_FAILED', 'The logo was not stored, so the current logo is unchanged. Try again in a moment.');
    }

    const clientIp = getClientIp(request);
    await recordAuditLog({
      userId: session.userId,
      actorName: session.fullName,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'ADMIN_BOOTH_LOGO_UPLOAD',
      resource: 'BOOTHS',
      summary: createHumanReadableSummary('ADMIN_BOOTH_LOGO_UPLOAD', {
        actorName: session.fullName,
        actorRole: session.role,
        details: `Uploaded logo ${sanitizedFileName}`,
      }),
      details: {
        fileName: sanitizedFileName,
        fileSize: file.size,
        mimeType,
        storageType: stored.isLocal ? 'LOCAL_STORAGE' : 'APPWRITE_STORAGE',
      },
      ipAddress: clientIp,
    });

    return NextResponse.json({
      success: true,
      url: stored.url,
      fileName: sanitizedFileName,
    });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return error.status === 413
        ? refuse(413, 'FILE_TOO_LARGE', 'Use a PNG or JPEG file under 3MB.')
        : refuse(error.status, 'NO_FILE_PROVIDED', 'A valid image file is required.');
    }
    console.error('Failed to upload booth logo:', error);
    return NextResponse.json(
      { success: false, error: 'UPLOAD_FAILED', message: 'Failed to process and store image file.' },
      { status: 500 }
    );
  }
}
