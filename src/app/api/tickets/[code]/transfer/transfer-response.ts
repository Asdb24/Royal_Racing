import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { readBodyWithLimit } from '@/lib/read-body';
import type { Viewer } from '@/modules/identity';
import {
  consumeTransferRateLimit,
  createTransfer,
  type CreateTransferError,
} from '@/modules/tickets';
import { checkSameOrigin } from '@/security/check-origin';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const bodySchema = z.object({ toEmail: z.string().trim().min(1).max(254) });

function statusForCreateError(error: CreateTransferError): number {
  switch (error) {
    case 'INVALID_EMAIL':
      return 400;
    case 'UNAUTHENTICATED':
      return 401;
    case 'EMAIL_NOT_VERIFIED':
    case 'SELF_TRANSFER':
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    default:
      return 409;
  }
}

export async function handleCreateTransferRequest(
  request: Request,
  context: { code: string },
  deps: { db: Db; viewer: Viewer | null; siteUrl?: string; ticketSecret?: string },
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) {
    return NextResponse.json({ error: 'FORBIDDEN_ORIGIN' }, { status: 403, headers: NO_STORE });
  }
  if (!deps.viewer) {
    return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401, headers: NO_STORE });
  }
  const rawText = await readBodyWithLimit(request, 16_384);
  if (rawText === null) {
    return NextResponse.json({ error: 'PAYLOAD_TOO_LARGE' }, { status: 413, headers: NO_STORE });
  }
  let rawBody: unknown;
  try {
    rawBody = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: 'INVALID_EMAIL' }, { status: 400, headers: NO_STORE });
  }
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: 'INVALID_EMAIL' }, { status: 400, headers: NO_STORE });
  }
  const allowed = await consumeTransferRateLimit(deps.db, deps.viewer.id);
  if (!allowed) {
    return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429, headers: NO_STORE });
  }
  const result = await createTransfer(deps.db, {
    actorId: deps.viewer.id,
    ticketCode: context.code,
    toEmail: parsed.data.toEmail,
    ticketSecret: deps.ticketSecret,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: statusForCreateError(result.error), headers: NO_STORE },
    );
  }
  return NextResponse.json(
    {
      transferId: result.value.transferId,
      toEmail: result.value.toEmail,
      expiresAt: result.value.expiresAt.toISOString(),
    },
    { status: 201, headers: NO_STORE },
  );
}
