import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { outbox, payments, refunds, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBookingFixture } from '@/modules/booking/hold-test-fixtures';
import {
  createSimulatorGateway,
  createStripeGateway,
  SIMULATOR_SIGNATURE_HEADER,
  signSimulatorWebhook,
} from '@/modules/payments';
import { holdAndCreatePayment, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { handleWebhookRequest } from './shared';
import Stripe from 'stripe';

const SIM_SECRET = 'hunt-sim-webhook-secret-0123456789abcdef';
const STRIPE_SECRET = 'sk_test_hunt_0123456789abcdef';
const STRIPE_WH_SECRET = 'whsec_hunt_0123456789abcdef';
const SITE_URL = 'https://royal-racing.example';

function makeSimRequest(payload: Record<string, unknown>, sigOverride?: string, timestampSec?: number): Request {
  const body = JSON.stringify(payload);
  const sig = sigOverride ?? signSimulatorWebhook(body, SIM_SECRET, timestampSec);
  return new Request(`${SITE_URL}/api/webhooks/simulator`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [SIMULATOR_SIGNATURE_HEADER]: sig },
    body,
  });
}

describe('simulator webhook replay and signature checks', () => {
  it('deduplicates replayed payment.succeeded (same eventId and new eventId) without duplicating tickets/outbox', async () => {
    const db = await createTestDb();
    await resetPhase4State(db);
    const fx = await seedBookingFixture(db);
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!],
      gateway: 'simulator',
      gatewayRef: 'sim_replay_1',
    });
    const gateway = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: SITE_URL });
    const payload = {
      id: 'evt_sim_replay_1',
      type: 'payment.succeeded',
      gatewayRef: payment.gatewayRef,
      amountMinor: order.totalMinor,
      currency: order.currency,
      chargeRef: 'ch_replay_1',
      paidAt: new Date().toISOString(),
    };

    const r1 = await handleWebhookRequest(makeSimRequest(payload), { db, gateway });
    const r2 = await handleWebhookRequest(makeSimRequest(payload), { db, gateway });
    const r3 = await handleWebhookRequest(
      makeSimRequest({ ...payload, id: 'evt_sim_replay_2', chargeRef: 'ch_replay_2' }),
      { db, gateway },
    );

    expect(r1.status).toBe(200);
    expect((await r1.json()).outcome).toBe('PAID');
    expect(r2.status).toBe(200);
    expect((await r2.json()).outcome).toBe('DUPLICATE');
    expect(r3.status).toBe(200);
    expect((await r3.json()).outcome).toBe('DUPLICATE');

    const issuedTickets = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
    const paidMails = (await db.select().from(outbox)).filter((o) => o.kind === 'order_paid_mail');
    expect(issuedTickets).toHaveLength(1);
    expect(paidMails).toHaveLength(1);
  });
});

describe('simulator webhook signature rejection', () => {
  it('rejects stale, future, missing, empty-prefix, and tampered simulator signatures', async () => {
    const db = await createTestDb();
    const gateway = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: SITE_URL });
    const nowSec = Math.floor(Date.now() / 1000);
    const bodyObj = { id: 'evt_sig_1', type: 'payment.expired', gatewayRef: 'sim_any' };
    const body = JSON.stringify(bodyObj);
    const goodSig = signSimulatorWebhook(body, SIM_SECRET, nowSec);

    const cases: Array<[string, string]> = [
      ['stale >5m', signSimulatorWebhook(body, SIM_SECRET, nowSec - 301)],
      ['future >5m', signSimulatorWebhook(body, SIM_SECRET, nowSec + 301)],
      ['empty header', ''],
      ['missing v1', `t=${nowSec}`],
      ['wrong prefix', `v2=${goodSig.split('v1=')[1]}`],
      ['whitespace corrupted body', goodSig],
    ];

    for (const [label, sig] of cases) {
      const reqBody = label === 'whitespace corrupted body' ? `${body} ` : body;
      const req = new Request(`${SITE_URL}/api/webhooks/simulator`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [SIMULATOR_SIGNATURE_HEADER]: sig },
        body: reqBody,
      });
      const res = await handleWebhookRequest(req, { db, gateway });
      expect(res.status, label).toBe(400);
    }
  });
});

describe('cross-order and refund webhook replay', () => {
  it('ignores payment.declined/expired replayed after payment.succeeded and cross-order eventId', async () => {
    const db = await createTestDb();
    await resetPhase4State(db);
    const fx = await seedBookingFixture(db);
    const o1 = await holdAndCreatePayment(db, fx, {
      userIndex: 0, seatIds: [fx.finishSeats[0]!], gateway: 'simulator', gatewayRef: 'sim_o1',
    });
    const o2 = await holdAndCreatePayment(db, fx, {
      userIndex: 1, seatIds: [fx.finishSeats[1]!], gateway: 'simulator', gatewayRef: 'sim_o2',
    });
    const gateway = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: SITE_URL });

    const pay1 = await handleWebhookRequest(
      makeSimRequest({
        id: 'evt_shared_1', type: 'payment.succeeded', gatewayRef: o1.payment.gatewayRef,
        amountMinor: o1.order.totalMinor, currency: o1.order.currency,
        chargeRef: 'ch_o1', paidAt: new Date().toISOString(),
      }),
      { db, gateway },
    );
    expect((await pay1.json()).outcome).toBe('PAID');

    const decAfterPaid = await handleWebhookRequest(
      makeSimRequest({ id: 'evt_dec_after', type: 'payment.declined', gatewayRef: o1.payment.gatewayRef }),
      { db, gateway },
    );
    expect((await decAfterPaid.json()).outcome).toBe('DUPLICATE');

    const expAfterPaid = await handleWebhookRequest(
      makeSimRequest({ id: 'evt_exp_after', type: 'payment.expired', gatewayRef: o1.payment.gatewayRef }),
      { db, gateway },
    );
    expect((await expAfterPaid.json()).outcome).toBe('DUPLICATE');

    // Cross-order replay using same eventId is deduplicated and cannot mark o2 paid.
    const cross = await handleWebhookRequest(
      makeSimRequest({
        id: 'evt_shared_1', type: 'payment.succeeded', gatewayRef: o2.payment.gatewayRef,
        amountMinor: o2.order.totalMinor, currency: o2.order.currency,
        chargeRef: 'ch_o2', paidAt: new Date().toISOString(),
      }),
      { db, gateway },
    );
    expect((await cross.json()).outcome).toBe('DUPLICATE');
    const [p2] = await db.select().from(payments).where(eq(payments.id, o2.payment.id));
    expect(p2!.status).toBe('open');
  });
});

describe('refund webhook replay and Stripe signature', () => {
  it('deduplicates replayed refund.succeeded webhooks and rejects stale Stripe signatures', async () => {
    const db = await createTestDb();
    await resetPhase4State(db);
    const fx = await seedBookingFixture(db);
    const o1 = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!], gateway: 'simulator', gatewayRef: 'sim_ref_1',
    });
    const [refRow] = await db
      .insert(refunds)
      .values({
        paymentId: o1.payment.id, orderId: o1.order.orderId, amountMinor: o1.order.totalMinor,
        reason: 'admin', note: 'test', key: 'hunt_ref_1', status: 'sent', gatewayRef: 'sim_re_1', attempt: 1,
      })
      .returning();
    const simGw = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: SITE_URL });
    const r1 = await handleWebhookRequest(
      makeSimRequest({ id: 'evt_r_1', type: 'refund.succeeded', gatewayRef: refRow!.gatewayRef }),
      { db, gateway: simGw },
    );
    const r2 = await handleWebhookRequest(
      makeSimRequest({ id: 'evt_r_1', type: 'refund.succeeded', gatewayRef: refRow!.gatewayRef }),
      { db, gateway: simGw },
    );
    expect((await r1.json()).outcome).toBe('UPDATED');
    expect((await r2.json()).outcome).toBe('DUPLICATE');

    // Stale Stripe webhook signature rejected
    const stripeGw = createStripeGateway({ secretKey: STRIPE_SECRET, webhookSecret: STRIPE_WH_SECRET });
    const sPayload = JSON.stringify({ id: 'evt_st_1', type: 'checkout.session.expired', data: { object: { id: 'cs_1' } } });
    const staleSig = Stripe.webhooks.generateTestHeaderString({
      payload: sPayload,
      secret: STRIPE_WH_SECRET,
      timestamp: Math.floor(Date.now() / 1000) - 600,
    });
    const stRes = await handleWebhookRequest(
      new Request(`${SITE_URL}/api/webhooks/stripe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': staleSig },
        body: sPayload,
      }),
      { db, gateway: stripeGw },
    );
    expect(stRes.status).toBe(400);
  });
});
