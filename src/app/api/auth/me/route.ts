import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/session';
import {
  CORE_TABLES,
  getCoreDatabaseId,
  getTablesDB,
  isNotFoundError,
  type BoothRow,
  type UserRow,
} from '@/lib/db/tablesdb';

export async function GET() {

  const session = await getCurrentUser();

  if (!session) {
    return NextResponse.json({ authenticated: false, user: null });
  }

  const tablesDB = getTablesDB();
  const databaseId = getCoreDatabaseId();

  let user: UserRow | null = null;
  try {
    user = await tablesDB.getRow<UserRow>({
      databaseId,
      tableId: CORE_TABLES.USERS,
      rowId: session.userId,
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      console.error('Auth me user lookup error:', error);
    }
    return NextResponse.json({ authenticated: false, user: null });
  }

  let booth: BoothRow | null = null;
  if (user.boothId) {
    try {
      booth = await tablesDB.getRow<BoothRow>({
        databaseId,
        tableId: CORE_TABLES.BOOTHS,
        rowId: user.boothId,
      });
    } catch (error) {
      if (!isNotFoundError(error)) {
        console.error('Auth me booth lookup error:', error);
      }
    }
  }

  const formattedBooth = booth
    ? {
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
      }
    : null;

  return NextResponse.json({
    authenticated: true,
    user: {
      id: user.$id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      boothId: user.boothId ?? null,
      booth: formattedBooth,
    },
  });
}
