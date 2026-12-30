import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import {
  getPackageDetail,
  getPackageStandSeats,
  type PackageReservedStandCode,
} from '@/modules/packages';

export const dynamic = 'force-dynamic';

const VALID_STANDS = new Set<string>(['bend', 'main', 'finish']);
const NO_STORE = { 'Cache-Control': 'private, no-store, must-revalidate' };

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const { slug } = await context.params;
  const database = db();
  const viewer = await getViewer(database, request.headers);
  const viewerIsDemo = viewer?.isDemo === true;

  const detail = await getPackageDetail(database, slug, { viewerIsDemo });
  if (!detail || detail.status === 'cancelled') {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: NO_STORE });
  }

  const standParam = new URL(request.url).searchParams.get('stand')?.trim() ?? '';
  if (standParam && !VALID_STANDS.has(standParam)) {
    return NextResponse.json({ error: 'INVALID_STAND' }, { status: 400, headers: NO_STORE });
  }

  const standCode = standParam
    ? (standParam as PackageReservedStandCode)
    : detail.stands[0]?.code;
  const seats = standCode
    ? await getPackageStandSeats(database, {
        packageId: detail.id,
        standCode,
        viewerId: viewer?.id,
        viewerIsDemo,
      })
    : [];

  return NextResponse.json(
    {
      packageId: detail.id,
      slug: detail.slug,
      status: detail.status,
      discountBps: detail.discountBps,
      currency: detail.currency,
      days: detail.days,
      stands: detail.stands,
      standCode: standCode ?? null,
      seats,
    },
    { status: 200, headers: NO_STORE },
  );
}
