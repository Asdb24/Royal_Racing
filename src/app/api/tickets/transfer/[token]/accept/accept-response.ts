import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import { acceptTransfer, type AcceptTransferError } from '@/modules/tickets';
import { checkSameOrigin } from '@/security/check-origin';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function statusForAcceptError(error: AcceptTransferError): number {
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

export async function handleAcceptTransferRequest(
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
  const result = await acceptTransfer(deps.db, {
    actorId: deps.viewer.id,
    token: context.token,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: statusForAcceptError(result.error), headers: NO_STORE },
    );
  }
  return NextResponse.json(
    { ticketCode: result.value.ticketCode, raceDaySlug: result.value.raceDaySlug },
    { status: 200, headers: NO_STORE },
  );
}
