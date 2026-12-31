'use server';

import crypto from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { expirePendingOrderEarly } from '@/modules/outbox';
import {
  SIMULATOR_SIGNATURE_HEADER,
  signSimulatorWebhook,
} from '@/modules/payments';
import { buildSignInRedirect } from '../../../(account)/_actions/next-target';
import type { SimulatorActionState } from './action-types';
import { loadSimulatorSession } from './simulator-data';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function resolveWebhookUrl(): string {
  const origin = new URL(env().SITE_URL).origin;
  return `${origin}/api/webhooks/simulator`;
}

async function postSignedSimulatorWebhook(payload: Record<string, unknown>): Promise<boolean> {
  const body = JSON.stringify(payload);
  const signature = signSimulatorWebhook(body, env().PAYMENT_SIMULATOR_SECRET);
  const res = await fetch(resolveWebhookUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [SIMULATOR_SIGNATURE_HEADER]: signature,
    },
    body,
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  return res.ok;
}

function buildSucceededPayload(
  gatewayRef: string,
  amountMinor: number,
  currency: 'USD' | 'JPY',
): Record<string, unknown> {
  const suffix = crypto.randomBytes(6).toString('hex');
  return {
    id: `evt_sim_${suffix}`,
    type: 'payment.succeeded',
    gatewayRef,
    amountMinor,
    currency,
    chargeRef: `ch_sim_${suffix}`,
    paidAt: new Date().toISOString(),
    cardBrand: 'Visa',
    cardLast4: '4242',
  };
}

function scheduleSucceededWebhook(payload: Record<string, unknown>): void {
  after(async () => {
    await new Promise((resolve) => setTimeout(resolve, 450));
    try {
      const ok = await postSignedSimulatorWebhook(payload);
      if (!ok) {
        console.error('Simulated webhook returned non-OK status');
      }
    } catch (err) {
      console.error(
        'Simulated webhook delivery failed:',
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  });
}

async function closedState(
  locale: Locale,
  gatewayRef: string,
  paymentStatus: 'succeeded' | 'declined' | 'expired',
): Promise<SimulatorActionState> {
  const [t, tOrders] = await Promise.all([
    getTranslations({ locale, namespace: 'orders.simulator' }),
    getTranslations({ locale, namespace: 'orders' }),
  ]);
  revalidatePath(localizedPath(locale, `/pay/simulator/${encodeURIComponent(gatewayRef)}`));
  return { status: 'closed', paymentStatus, message: t('closedBody', { status: tOrders(`paymentStatus.${paymentStatus}`) }) };
}

export async function simulateOutcomeAction(
  _prevState: SimulatorActionState,
  formData: FormData,
): Promise<SimulatorActionState> {
  const locale = resolveLocale(formData.get('locale'));
  const gatewayRef = String(formData.get('gatewayRef') ?? '').trim();
  const outcome = String(formData.get('outcome') ?? '').trim();
  const viewer = await getViewer(db(), await headers());
  if (!viewer) {
    const next = localizedPath(locale, `/pay/simulator/${encodeURIComponent(gatewayRef)}`);
    redirect(buildSignInRedirect(locale, next));
  }
  const session = await loadSimulatorSession(viewer.id, gatewayRef);
  const t = await getTranslations({ locale, namespace: 'orders.simulator' });
  if (!session) {
    return { status: 'error', message: t('errorGeneric') };
  }
  if (session.paymentStatus !== 'open') return closedState(locale, gatewayRef, session.paymentStatus);
  if (outcome === 'close') redirect(localizedPath(locale, `/checkout/${session.orderCode}`));
  if (outcome === 'declined') {
    const ok = await postSignedSimulatorWebhook({
      id: `evt_sim_${crypto.randomBytes(6).toString('hex')}`,
      type: 'payment.declined',
      gatewayRef: session.gatewayRef,
    });
    if (!ok) return { status: 'error', message: t('errorGeneric') };
    redirect(`${localizedPath(locale, `/orders/${session.orderCode}`)}?from=declined`);
  }
  if (outcome === 'late') {
    if (!(await expirePendingOrderEarly(db(), session.orderId, viewer.id))) {
      // Another tab may have paid or cancelled it. An order that just ran out by itself still gets its late payment.
      const latest = await loadSimulatorSession(viewer.id, gatewayRef);
      if (!latest) return { status: 'error', message: t('errorGeneric') };
      if (latest.paymentStatus === 'open') redirect(localizedPath(locale, `/orders/${session.orderCode}`));
      if (latest.orderStatus !== 'expired' || latest.paymentStatus !== 'expired') {
        return closedState(locale, gatewayRef, latest.paymentStatus);
      }
    }
    const ok = await postSignedSimulatorWebhook(
      buildSucceededPayload(session.gatewayRef, session.amountMinor, session.currency),
    );
    if (!ok) return { status: 'error', message: t('errorGeneric') };
    redirect(`${localizedPath(locale, `/orders/${session.orderCode}`)}?returning=1`);
  }
  if (outcome === 'succeeded') {
    scheduleSucceededWebhook(
      buildSucceededPayload(session.gatewayRef, session.amountMinor, session.currency),
    );
    redirect(`${localizedPath(locale, `/orders/${session.orderCode}`)}?returning=1`);
  }
  return { status: 'error', message: t('errorGeneric') };
}
