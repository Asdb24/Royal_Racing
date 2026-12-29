import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { requireActor } from '@/modules/access';
import { buildSampleCsv, isImportDatasetType } from '@/modules/admin';
import { getViewer } from '@/modules/identity';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const viewer = await getViewer(db(), request.headers);
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const url = new URL(request.url);
  const rawType = (url.searchParams.get('type') ?? '').trim();
  if (!isImportDatasetType(rawType)) {
    return NextResponse.json({ error: 'INVALID_DATASET' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const csv = buildSampleCsv(rawType);
  return new NextResponse(`\uFEFF${csv}`, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="royal-racing-${rawType}-template.csv"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
