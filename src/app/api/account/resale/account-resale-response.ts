import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import { listUserResaleListings } from '@/modules/resale';
import { jsonError, PRIVATE_NO_STORE } from '../../resale/http';

export async function handleAccountResaleResponse(deps: {
  db: Db;
  viewer: Viewer | null;
}): Promise<NextResponse> {
  if (!deps.viewer) return jsonError('UNAUTHENTICATED', 401);
  const items = await listUserResaleListings(deps.db, deps.viewer.id);
  return NextResponse.json({ items }, { status: 200, headers: PRIVATE_NO_STORE });
}
