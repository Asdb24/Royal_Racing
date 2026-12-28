import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { checkDatabase } from '@/db/health';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const ok = await checkDatabase(db());
  if (ok) {
    return NextResponse.json({ status: 'ok' }, { status: 200 });
  }
  return NextResponse.json({ status: 'database_unavailable' }, { status: 503 });
}
