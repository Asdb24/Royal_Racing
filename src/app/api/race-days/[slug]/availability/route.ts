import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db/client';
import { getRaceDayAvailability, type StandCode } from '@/modules/booking';

export const dynamic = 'force-dynamic';

const standParamSchema = z.enum(['bend', 'main', 'finish', 'standing']);

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const { slug } = await context.params;
  const url = new URL(request.url);
  const standRaw = url.searchParams.get('stand');

  let standCode: StandCode | undefined;
  if (standRaw !== null && standRaw !== '') {
    const parsed = standParamSchema.safeParse(standRaw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'INVALID_STAND' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    standCode = parsed.data;
  }

  const database = db();
  let viewerId: string | undefined;
  const cookieHeader = request.headers.get('cookie') ?? '';
  if (/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(cookieHeader)) {
    const { getViewer } = await import('@/modules/identity');
    const viewer = await getViewer(database, request.headers);
    viewerId = viewer?.id;
  }

  const result = await getRaceDayAvailability(database, {
    slug,
    standCode,
    viewerId,
  });
  if (!result) {
    return NextResponse.json(
      { error: 'NOT_FOUND' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
