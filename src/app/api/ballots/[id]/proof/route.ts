import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { getBallotProof } from '@/modules/ballot';

export const dynamic = 'force-dynamic';

const POSITIVE_INT_RE = /^[1-9]\d*$/;

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id: rawId } = await context.params;
  if (!POSITIVE_INT_RE.test(rawId)) {
    return NextResponse.json(
      { error: 'INVALID_ID' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const lotteryId = Number(rawId);
  if (!isPgId(lotteryId)) {
    return NextResponse.json(
      { error: 'INVALID_ID' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const proof = await getBallotProof(db(), lotteryId);
  if (!proof) {
    return NextResponse.json(
      { error: 'NOT_FOUND' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(proof, {
    status: 200,
    headers: { 'Cache-Control': 'public, max-age=300, s-maxage=300' },
  });
}
