import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import {
  returnTransferredTicket,
  type ReturnTransferredTicketError,
} from '@/modules/tickets';
import { checkSameOrigin } from '@/security/check-origin';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function statusForReturnError(error: ReturnTransferredTicketError): number {
  switch (error) {
    case 'UNAUTHENTICATED':
      return 401;
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    default:
      return 409;
  }
}

export async function handleReturnTicketRequest(
  request: Request,
  context: { code: string },
  deps: { db: Db; viewer: Viewer | null; siteUrl?: string },
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) {
    return NextResponse.json({ error: 'FORBIDDEN_ORIGIN' }, { status: 403, headers: NO_STORE });
  }
  if (!deps.viewer) {
    return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401, headers: NO_STORE });
  }
  const result = await returnTransferredTicket(deps.db, {
    actorId: deps.viewer.id,
    ticketCode: context.code,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: statusForReturnError(result.error), headers: NO_STORE },
    );
  }
  return NextResponse.json({ status: 'returned', ...result.value }, { status: 200, headers: NO_STORE });
}
