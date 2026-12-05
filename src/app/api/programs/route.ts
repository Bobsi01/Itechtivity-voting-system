import { NextResponse } from 'next/server';
import { Query } from 'node-appwrite';
import {
  CORE_TABLES,
  listAllRows,
  type AcademicProgramRow,
} from '@/lib/db/tablesdb';
import { getCurrentUser } from '@/lib/auth/session';

export async function GET() {

  const session = await getCurrentUser();
  if (!session) {
    return NextResponse.json(
      { success: false, error: 'UNAUTHENTICATED' },
      { status: 401 }
    );
  }

  try {
    const programs = await listAllRows<AcademicProgramRow>(
      CORE_TABLES.ACADEMIC_PROGRAMS,
      [Query.equal('isActive', true), Query.orderAsc('order'), Query.orderAsc('code')]
    );

    return NextResponse.json({
      success: true,
      programs: programs.map((p) => ({
        id: p.$id,
        code: p.code,
        name: p.name,
        label: `${p.code} - ${p.name}`,
      })),
    });
  } catch (error) {
    console.error('Failed to fetch active programs:', error);
    return NextResponse.json(
      { success: false, error: 'FAILED_TO_FETCH_PROGRAMS' },
      { status: 500 }
    );
  }
}
