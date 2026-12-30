import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import { declineTransfer, type DeclineTransferError } from '@/modules/tickets';
import { checkSameOrigin } from '@/security/check-origin';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function statusForDeclineError(error: DeclineTransferError): number {
  switch (error) {
    case 'UNAUTHENTICATED':
      return 401;
    case 'EMAIL_NOT_VERIFIED':
    case 'EMAIL_MISMATCH':
    case 'SELF_TRANSFER':
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    default:
      return 409;
  }
}

export async function handleDeclineTransferRequest(
  request: Request,
  context: { token: string },
  deps: { db: Db; viewer: Viewer | null; siteUrl?: string },
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) {
    return NextResponse.json({ error: 'FORBIDDEN_ORIGIN' }, { status: 403, headers: NO_STORE });
  }
  if (!deps.viewer) {
    return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401, headers: NO_STORE });
  }
  const result = await declineTransfer(deps.db, {
    actorId: deps.viewer.id,
    token: context.token,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: statusForDeclineError(result.error), headers: NO_STORE },
    );
  }
  return NextResponse.json(result.value, { status: 200, headers: NO_STORE });
}
