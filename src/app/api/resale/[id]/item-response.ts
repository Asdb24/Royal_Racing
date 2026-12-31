import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import { isDemoMode } from '@/env';
import { readBodyWithLimit } from '@/lib/read-body';
import { isDemoResetInProgress } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import { getPublicResaleListing, holdResaleListing, withdrawResaleListing } from '@/modules/resale';
import { checkSameOrigin } from '@/security/check-origin';
import {
  holdResaleBodySchema,
  jsonError,
  parsePositiveIntParam,
  PRIVATE_NO_STORE,
  resaleErrorStatus,
} from '../http';

export interface ResaleItemDeps {
  db: Db;
  viewer: Viewer | null;
  siteUrl?: string;
}

export async function handleDetailResaleResponse(
  rawId: string,
  deps: ResaleItemDeps,
): Promise<NextResponse> {
  const listingId = parsePositiveIntParam(rawId);
  if (!listingId) return jsonError('NOT_FOUND', 404);
  const listing = await getPublicResaleListing(deps.db, listingId, {
    viewerIsDemo: deps.viewer?.isDemo === true,
  });
  if (!listing) return jsonError('NOT_FOUND', 404);
  return NextResponse.json(listing, { status: 200, headers: PRIVATE_NO_STORE });
}

export async function handleWithdrawResaleResponse(
  request: Request,
  rawId: string,
  deps: ResaleItemDeps,
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) return jsonError('FORBIDDEN_ORIGIN', 403);
  if (!deps.viewer) return jsonError('UNAUTHENTICATED', 401);
  if (isDemoMode() && deps.viewer.isDemo && (await isDemoResetInProgress(deps.db))) {
    return jsonError('DEMO_RESET_IN_PROGRESS', 503);
  }
  const listingId = parsePositiveIntParam(rawId);
  if (!listingId) return jsonError('NOT_FOUND', 404);
  const res = await withdrawResaleListing(deps.db, { actorId: deps.viewer.id, listingId });
  if (!res.ok) return jsonError(res.error, resaleErrorStatus(res.error));
  return NextResponse.json({ listing: res.value }, { status: 200, headers: PRIVATE_NO_STORE });
}

export async function handleHoldResaleResponse(
  request: Request,
  rawId: string,
  deps: ResaleItemDeps,
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) return jsonError('FORBIDDEN_ORIGIN', 403);
  if (!deps.viewer) return jsonError('UNAUTHENTICATED', 401);
  if (isDemoMode() && deps.viewer.isDemo && (await isDemoResetInProgress(deps.db))) {
    return jsonError('DEMO_RESET_IN_PROGRESS', 503);
  }
  const listingId = parsePositiveIntParam(rawId);
  if (!listingId) return jsonError('NOT_FOUND', 404);
  const text = await readBodyWithLimit(request, 16_384);
  if (text === null) {
    return jsonError('PAYLOAD_TOO_LARGE', 413);
  }
  let rawBody: unknown = {};
  try {
    if (text.trim().length > 0) rawBody = JSON.parse(text);
  } catch {
    return jsonError('INVALID_INPUT', 400);
  }
  const parsed = holdResaleBodySchema.safeParse(rawBody);
  if (!parsed.success) return jsonError('INVALID_INPUT', 400);
  const res = await holdResaleListing(deps.db, {
    buyerId: deps.viewer.id,
    listingId,
    locale: parsed.data.locale,
  });
  if (!res.ok) return jsonError(res.error, resaleErrorStatus(res.error));
  return NextResponse.json(
    { order: res.value.order },
    { status: res.value.reusedExisting ? 200 : 201, headers: PRIVATE_NO_STORE },
  );
}
