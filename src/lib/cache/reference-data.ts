import { revalidateTag, unstable_cache } from 'next/cache';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  listAllRows,
  type AcademicProgramRow,
  type AwardRow,
  type BoothRow,
} from '@/lib/db/tablesdb';

// Booths, awards and programs change a handful of times before the event and almost never
// during it, yet the public pages and every scanner poll used to re-read them per request.
// Display paths read them from here; vote and bind preconditions keep reading them live.

export const PUBLIC_CATALOG_TAG = 'public-catalog';

const CATALOG_REVALIDATE_SECONDS = 300;
const AWARDS_TTL_MS = 30_000;

export interface PublicCatalog {
  booths: BoothRow[];
  activeAwards: AwardRow[];
  activePrograms: AcademicProgramRow[];
}

async function loadPublicCatalog(): Promise<PublicCatalog> {

  const [booths, activeAwards, activePrograms] = await Promise.all([
    listAllRows<BoothRow>(CORE_TABLES.BOOTHS, [Query.orderAsc('code')]),
    listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.equal('isActive', true), Query.orderAsc('slotNumber')]),
    listAllRows<AcademicProgramRow>(CORE_TABLES.ACADEMIC_PROGRAMS, [
      Query.equal('isActive', true),
      Query.orderAsc('order'),
      Query.orderAsc('code'),
    ]),
  ]);

  return { booths, activeAwards, activePrograms };
}

/**
 * Public pages only: unstable_cache needs a Next.js request or build scope, so Route Handlers
 * (which the tsx suites call directly) use getAwardsCached instead.
 */
export const readPublicCatalog = unstable_cache(loadPublicCatalog, ['public-catalog-v1'], {
  tags: [PUBLIC_CATALOG_TAG],
  revalidate: CATALOG_REVALIDATE_SECONDS,
});

let awardsMemo: { rows: Promise<AwardRow[]>; expiresAt: number } | null = null;

/**
 * All awards ordered by slot, shared across requests on this server instance for 30 s.
 * Concurrent callers share one in-flight read, and a failed read is not remembered.
 */
export function getAwardsCached(): Promise<AwardRow[]> {

  const now = Date.now();
  if (awardsMemo && awardsMemo.expiresAt > now) {
    return awardsMemo.rows;
  }

  const rows = listAllRows<AwardRow>(CORE_TABLES.AWARDS, [Query.orderAsc('slotNumber')]);
  const entry = { rows, expiresAt: now + AWARDS_TTL_MS };
  awardsMemo = entry;
  rows.catch(() => {
    if (awardsMemo === entry) awardsMemo = null;
  });

  return rows;
}

/**
 * Call after a committed change to booths, awards or programs. Other server instances keep
 * their copies until the TTLs above expire.
 */
export function invalidateReferenceData(): void {

  awardsMemo = null;

  // Best-effort after a commit (code-craftsmanship Gate 3): revalidateTag throws outside a
  // Next.js request scope, as in the tsx suites, and a stale page must not fail the mutation.
  try {
    revalidateTag(PUBLIC_CATALOG_TAG, 'max');
  } catch (error) {
    console.warn('[Reference data] Public catalog revalidation skipped:', error instanceof Error ? error.message : error);
  }
}
