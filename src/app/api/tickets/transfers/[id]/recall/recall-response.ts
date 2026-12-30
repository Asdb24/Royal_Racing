import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import { recallTransfer, type RecallTransferError } from '@/modules/tickets';
import { checkSameOrigin } from '@/security/check-origin';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function statusForRecallError(error: RecallTransferError): number {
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

export async function handleRecallTransferRequest(
  request: Request,
  context: { id: string },
  deps: { db: Db; viewer: Viewer | null; siteUrl?: string },
): Promise<NextResponse> {
  if (!checkSameOrigin(request, deps.siteUrl)) {
    return NextResponse.json({ error: 'FORBIDDEN_ORIGIN' }, { status: 403, headers: NO_STORE });
  }
  if (!deps.viewer) {
    return NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401, headers: NO_STORE });
  }
  if (!/^\d+$/.test(context.id)) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: NO_STORE });
  }
  const transferId = Number(context.id);
  const result = await recallTransfer(deps.db, { actorId: deps.viewer.id, transferId });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: statusForRecallError(result.error), headers: NO_STORE },
    );
  }
  return NextResponse.json(result.value, { status: 200, headers: NO_STORE });
}
