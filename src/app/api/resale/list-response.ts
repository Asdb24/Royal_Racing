import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import { isDemoMode } from '@/env';
import { readBodyWithLimit } from '@/lib/read-body';
import { isDemoResetInProgress } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import { createResaleListing, listPublicResaleListings } from '@/modules/resale';
import { checkSameOrigin } from '@/security/check-origin';
import {
  createResaleBodySchema,
  isInvalidPriceOnly,
  jsonError,
  listResaleQuerySchema,
  PRIVATE_NO_STORE,
  resaleErrorStatus,
} from './http';

export interface ResaleListDeps {
  db: Db;
  viewer: Viewer | null;
  siteUrl?: string;
}

export async function handleListResaleResponse(
  request: Request,
  deps: ResaleListDeps,
): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const query = listResaleQuerySchema.safeParse(
    Object.fromEntries([...searchParams].filter(([, value]) => value !== '')),
  );
  if (!query.success) return jsonError('INVALID_INPUT', 400);

  const page = await listPublicResaleListings(deps.db, {
    ...query.data,
    viewerIsDemo: deps.viewer?.isDemo === true,
  });
  return NextResponse.json(page, { status: 200, headers: PRIVATE_NO_STORE });
}

export async function handleCreateResaleResponse(
  request: Request,
  deps: ResaleListDeps,
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) {
    return jsonError('FORBIDDEN_ORIGIN', 403);
  }
  if (!deps.viewer) {
    return jsonError('UNAUTHENTICATED', 401);
  }
  if (isDemoMode() && deps.viewer.isDemo && (await isDemoResetInProgress(deps.db))) {
    return jsonError('DEMO_RESET_IN_PROGRESS', 503);
  }
  const rawText = await readBodyWithLimit(request, 16_384);
  if (rawText === null) {
    return jsonError('PAYLOAD_TOO_LARGE', 413);
  }
  let rawBody: unknown;
  try {
    rawBody = JSON.parse(rawText);
  } catch {
    return jsonError('INVALID_INPUT', 400);
  }
  const parsed = createResaleBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return isInvalidPriceOnly(parsed.error) ? jsonError('INVALID_PRICE', 422) : jsonError('INVALID_INPUT', 400);
  }
  const res = await createResaleListing(deps.db, {
    actorId: deps.viewer.id,
    ticketCode: parsed.data.ticketCode,
    askPriceMinor: parsed.data.askPriceMinor,
  });
  if (!res.ok) {
    return jsonError(res.error, resaleErrorStatus(res.error));
  }
  return NextResponse.json({ listing: res.value }, { status: 201, headers: PRIVATE_NO_STORE });
}
