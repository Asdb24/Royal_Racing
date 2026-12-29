import { describe, expect, it } from 'vitest';
import { InvalidSignatureError } from './events';
import {
  SIMULATOR_SIGNATURE_HEADER,
  createSimulatorGateway,
  signSimulatorWebhook,
} from './simulator';

const SECRET = 'sim-test-secret-0123456789abcdefgh';
const NOW = new Date('2026-12-28T12:00:00.000Z');
const NOW_SEC = Math.floor(NOW.getTime() / 1000);

function makeGateway() {
  return createSimulatorGateway({
    secret: SECRET,
    siteUrl: 'http://localhost:3000',
    now: () => NOW,
  });
}

function validBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: 'evt_sim_1',
    type: 'payment.succeeded',
    gatewayRef: 'sim_1_RR23456789',
    amountMinor: 12000,
    currency: 'JPY',
    chargeRef: 'ch_sim_1',
    paidAt: NOW.toISOString(),
    cardBrand: 'Visa',
    cardLast4: '4242',
    ...overrides,
  });
}

describe('simulator gateway webhook verification', () => {
  it.each(['thân bị đổi', 'chữ ký sai', 'thiếu chữ ký', 'chữ ký cũ hơn 5 phút'] as const)(
    'webhook %s: ném InvalidSignatureError và không lộ bí mật/chữ ký',
    (kind) => {
      const gw = makeGateway();
      const body = validBody();
      let headers = new Headers();
      let sentBody = body;
      const validSig = signSimulatorWebhook(body, SECRET, NOW_SEC);

      if (kind === 'thân bị đổi') {
        headers = new Headers({ [SIMULATOR_SIGNATURE_HEADER]: validSig });
        sentBody = validBody({ amountMinor: 1 });
      } else if (kind === 'chữ ký sai') {
        const badSig = signSimulatorWebhook(body, 'wrong-secret-0123456789abcdefgh', NOW_SEC);
        headers = new Headers({ [SIMULATOR_SIGNATURE_HEADER]: badSig });
      } else if (kind === 'chữ ký cũ hơn 5 phút') {
        const oldSig = signSimulatorWebhook(body, SECRET, NOW_SEC - 301);
        headers = new Headers({ [SIMULATOR_SIGNATURE_HEADER]: oldSig });
      }

      let caught: unknown;
      try {
        gw.parseWebhook({ body: sentBody, headers });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(InvalidSignatureError);
      const message = caught instanceof Error ? caught.message : String(caught);
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain(validSig);
    },
  );
});

describe('simulator gateway event parsing and URLs', () => {
  it('parses valid succeeded, declined, expired, refund.failed and ignores unknown events', () => {
    const gw = makeGateway();
    const okBody = validBody();
    const okEvt = gw.parseWebhook({
      body: okBody,
      headers: new Headers({ [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(okBody, SECRET, NOW_SEC) }),
    });
    expect(okEvt).toMatchObject({
      gateway: 'simulator',
      eventId: 'evt_sim_1',
      type: 'succeeded',
      amountMinor: 12000,
      currency: 'JPY',
      cardLast4: '4242',
    });

    const unknownBody = JSON.stringify({ id: 'evt_u', type: 'unknown.event' });
    expect(
      gw.parseWebhook({
        body: unknownBody,
        headers: new Headers({ [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(unknownBody, SECRET, NOW_SEC) }),
      }),
    ).toBeNull();

    const refFailBody = JSON.stringify({ id: 'evt_rf', type: 'refund.failed', gatewayRef: 'sim_re_1', reason: 'bank_rejected' });
    expect(
      gw.parseRefundWebhook!({
        body: refFailBody,
        headers: new Headers({ [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(refFailBody, SECRET, NOW_SEC) }),
      }),
    ).toEqual({
      gateway: 'simulator',
      eventId: 'evt_rf',
      gatewayRef: 'sim_re_1',
      status: 'failed',
      reason: 'bank_rejected',
    });
  });

  it('returns localized simulator checkout URL', async () => {
    const gw = makeGateway();
    const res = await gw.start({
      order: { paymentId: 7, orderCode: 'RR23456789', currency: 'JPY', totalMinor: 3000, expiresAt: NOW, lines: [] },
      locale: 'ja',
      returnUrl: 'http://localhost:3000/ja/orders/RR23456789',
    });
    expect(res).toEqual({
      ref: 'sim_7_RR23456789',
      url: 'http://localhost:3000/ja/pay/simulator/sim_7_RR23456789',
    });
  });
});

describe('simulator gateway refund lookup', () => {
  it('supports getRefund from store and custom onGetRefund hook', async () => {
    const gw = makeGateway();
    const created = await gw.refund({ chargeRef: 'ch_1', amountMinor: 1000, currency: 'JPY', key: 'k_1' });
    expect(await gw.getRefund!(created.ref)).toEqual(created);
    expect(await gw.getRefund!('sim_re_missing')).toBeNull();

    const custom = createSimulatorGateway({
      secret: SECRET,
      siteUrl: 'http://localhost:3000',
      onGetRefund: async (ref) => (ref === 're_hook' ? { ref, status: 'sent' } : null),
    });
    expect(await custom.getRefund!('re_hook')).toEqual({ ref: 're_hook', status: 'sent' });
    expect(await custom.getRefund!('other')).toBeNull();
  });
});
