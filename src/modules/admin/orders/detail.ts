import type { Db } from '@/db/client';
import { maskEmailForDemoAdmin, maskTextForDemoAdmin } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { selectSettlingPayment } from '@/modules/payments';
import { requireActor } from '@/modules/access';
import type { Currency } from '../types';
import {
  fetchOrderAddOns,
  fetchOrderCheckIns,
  fetchOrderHeader,
  fetchOrderInvoices,
  fetchOrderPayments,
  fetchOrderRefunds,
  fetchOrderTickets,
} from './detail-queries';
import { redactOrderRelationsForDemoAdmin } from './detail-redact';
import { computeAdminRefundPreview } from './refund-preview';
import { fetchOrderActiveResaleCount } from './resale-queries';
import { buildOrderTimeline } from './timeline';
import type { AdminOrderDetail, OrderStatus } from './types';

function buildOrderPreview(
  header: NonNullable<Awaited<ReturnType<typeof fetchOrderHeader>>>,
  rel: {
    tickets: Awaited<ReturnType<typeof fetchOrderTickets>>;
    addOns: Awaited<ReturnType<typeof fetchOrderAddOns>>;
    refunds: Awaited<ReturnType<typeof fetchOrderRefunds>>;
  },
  hasSettlingPayment: boolean,
  activeResaleListingCount: number,
  actorIsDemo: boolean,
) {
  const alreadyRefunded = rel.refunds.some((r) => r.key === `admin_order:${header.id}`);
  const rawPreview = computeAdminRefundPreview({
    orderStatus: header.status as OrderStatus,
    currency: header.currency as Currency,
    hasSettlingPayment,
    alreadyRefunded,
    activeResaleListingCount,
    tickets: rel.tickets,
    addOns: rel.addOns,
  });
  return actorIsDemo && !header.isDemo ? { ...rawPreview, canRefund: false } : rawPreview;
}

function assembleOrderDetail(
  header: NonNullable<Awaited<ReturnType<typeof fetchOrderHeader>>>,
  rel: {
    tickets: Awaited<ReturnType<typeof fetchOrderTickets>>;
    addOns: Awaited<ReturnType<typeof fetchOrderAddOns>>;
    payments: Awaited<ReturnType<typeof fetchOrderPayments>>;
    refunds: Awaited<ReturnType<typeof fetchOrderRefunds>>;
    invoices: Awaited<ReturnType<typeof fetchOrderInvoices>>;
    checkIns: Awaited<ReturnType<typeof fetchOrderCheckIns>>;
  },
  hasSettlingPayment: boolean,
  activeResaleListingCount: number,
  actorIsDemo: boolean,
): AdminOrderDetail & { demoProtected: boolean } {
  const demoProtected = actorIsDemo && !header.isDemo;
  const effectiveRel = demoProtected ? redactOrderRelationsForDemoAdmin(rel) : rel;
  const refundPreview = buildOrderPreview(header, rel, hasSettlingPayment, activeResaleListingCount, actorIsDemo);
  const timeline = buildOrderTimeline({
    orderCode: header.code,
    orderCreatedAt: header.createdAt,
    currency: header.currency as Currency,
    totalMinor: header.totalMinor,
    payments: effectiveRel.payments,
    tickets: effectiveRel.tickets,
    invoices: effectiveRel.invoices,
    checkIns: effectiveRel.checkIns,
    refunds: effectiveRel.refunds,
  });
  return {
    id: header.id, code: header.code, status: header.status as OrderStatus,
    currency: header.currency as Currency, totalMinor: header.totalMinor, addOnsMinor: header.addOnsMinor,
    taxRateBps: header.taxRateBps, locale: header.locale, expiresAt: header.expiresAt,
    extensions: header.extensions, createdAt: header.createdAt,
    buyer: {
      id: demoProtected ? null : (header.buyerId ?? null),
      name: maskTextForDemoAdmin(header.buyerName ?? null, Boolean(header.buyerIsDemo) && Boolean(header.isDemo), actorIsDemo),
      email: maskEmailForDemoAdmin(header.buyerEmail ?? null, Boolean(header.buyerIsDemo) && Boolean(header.isDemo), actorIsDemo),
    },
    raceDay: {
      id: header.raceDayId, slug: header.raceDaySlug, onDate: header.onDate,
      firstRaceAt: header.firstRaceAt, status: header.raceDayStatus, venueNameEn: header.venueNameEn,
      venueNameJa: header.venueNameJa, venueTimezone: header.venueTimezone,
    },
    ...effectiveRel, timeline, refundPreview, demoProtected,
  };
}

export async function getAdminOrderDetail(
  db: Db,
  actor: Viewer | null,
  code: string,
): Promise<Result<(AdminOrderDetail & { demoProtected: boolean }) | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  const header = await fetchOrderHeader(db, code);
  if (!header) return { ok: true, value: null };

  const demoProtected = auth.value.isDemo === true && !header.isDemo;
  const [ticketRows, addOnRows, paymentRows, refundRows, invoiceRows, checkInRows, activeResaleCount, settling] =
    await Promise.all([
      fetchOrderTickets(db, header.id),
      fetchOrderAddOns(db, header.id),
      fetchOrderPayments(db, header.id),
      fetchOrderRefunds(db, header.id),
      fetchOrderInvoices(db, header.id),
      fetchOrderCheckIns(db, header.id),
      demoProtected ? Promise.resolve(0) : fetchOrderActiveResaleCount(db, header.id),
      selectSettlingPayment(db, {
        id: header.id,
        currency: header.currency as Currency,
        totalMinor: header.totalMinor,
      }),
    ]);

  return {
    ok: true,
    value: assembleOrderDetail(
      header,
      {
        tickets: ticketRows,
        addOns: addOnRows,
        payments: paymentRows,
        refunds: refundRows,
        invoices: invoiceRows,
        checkIns: checkInRows,
      },
      settling !== null,
      activeResaleCount,
      auth.value.isDemo === true,
    ),
  };
}
