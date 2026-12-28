import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import {
  InvalidSignatureError,
  applyRefundWebhookEvent,
  settlePayment,
  type PaymentGateway,
} from '@/modules/payments';

const MAX_WEBHOOK_BYTES = 1_048_576;

async function readBodyWithLimit(request: Request, maxBytes: number): Promise<string | null> {
  const declaredLen = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

export interface WebhookHandlerDeps {
  db: Db;
  gateway: PaymentGateway;
  scheduleOutbox?: () => void;
}

export async function handleWebhookRequest(
  request: Request,
  deps: WebhookHandlerDeps,
): Promise<NextResponse> {
  const body = await readBodyWithLimit(request, MAX_WEBHOOK_BYTES);
  if (body === null) {
    return NextResponse.json({ error: 'PAYLOAD_TOO_LARGE' }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
  }

  let paymentEvent;
  let refundEvent = null;
  try {
    paymentEvent = deps.gateway.parseWebhook({ body, headers: request.headers });
    if (!paymentEvent && deps.gateway.parseRefundWebhook) {
      refundEvent = deps.gateway.parseRefundWebhook({ body, headers: request.headers });
    }
  } catch (err) {
    if (err instanceof InvalidSignatureError) {
      return NextResponse.json({ error: 'INVALID_SIGNATURE' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  if (!paymentEvent && !refundEvent) {
    return NextResponse.json({ ok: true, ignored: true }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    if (paymentEvent) {
      const outcome = await settlePayment(deps.db, paymentEvent);
      if (outcome === 'UNKNOWN_PAYMENT') {
        return NextResponse.json({ error: 'PAYMENT_NOT_READY' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
      deps.scheduleOutbox?.();
      return NextResponse.json({ ok: true, outcome }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }
    const outcome = await applyRefundWebhookEvent(deps.db, refundEvent!);
    if (outcome === 'UNKNOWN') {
      return NextResponse.json({ error: 'REFUND_NOT_READY' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ ok: true, outcome }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error(`Webhook processing failed (${deps.gateway.id}):`, err instanceof Error ? err.name : 'UnknownError');
    return NextResponse.json({ error: 'INTERNAL_ERROR' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
