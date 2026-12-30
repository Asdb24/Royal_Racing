import { and, eq, inArray } from 'drizzle-orm';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { resaleListings } from '@/db/schema';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { requireActor } from '@/modules/access';
import { getAdminOrderDetail } from '@/modules/admin';
import { getViewer } from '@/modules/identity';
import { AdminProperName } from '@/ui/admin/admin-proper-name';
import {
  OrderAddOnsSection,
  OrderInvoicesSection,
  OrderRefundsSection,
  OrderTicketsSection,
} from '@/ui/admin/order-detail-sections';
import { OrderRefundForm } from '@/ui/admin/order-refund-form';
import { OrderTimeline } from '@/ui/admin/order-timeline';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale, code } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const viewer = await getViewer(db(), await headers());
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) {
    return { robots: { index: false, follow: false } };
  }
  return buildAdminMetadata(resolved, `/admin/orders/${code}`, 'admin.orderDetail', {
    title: `${code.toUpperCase()} | Royal Racing`,
  });
}

export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale: rawLocale, code } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const result = await getAdminOrderDetail(db(), viewer, code);
  if (!result.ok || !result.value) {
    notFound();
  }

  const order = result.value;
  const activeResaleRows = await db()
    .select({
      ticketId: resaleListings.ticketId,
      status: resaleListings.status,
      askPriceMinor: resaleListings.askPriceMinor,
    })
    .from(resaleListings)
    .where(and(eq(resaleListings.sellerOrderId, order.id), inArray(resaleListings.status, ['listed', 'held'])));
  const activeResaleByTicketId = new Map(
    activeResaleRows
      .filter((row): row is { ticketId: number; status: 'listed' | 'held'; askPriceMinor: number } =>
        row.status === 'listed' || row.status === 'held',
      )
      .map((row) => [row.ticketId, { status: row.status, askPriceMinor: row.askPriceMinor }]),
  );
  const [t, tStatus, tShared] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.orderDetail' }),
    getTranslations({ locale, namespace: 'admin.orderStatus' }),
    getTranslations({ locale, namespace: 'admin.shared' }),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <Link
          href="/admin/orders"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {t('backLink')}
        </Link>
      </div>

      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink tabular-nums">
          {order.code}
        </h1>
        <p className="text-base text-ink tabular-nums">
          <AdminProperName
            nameEn={order.raceDay.venueNameEn}
            nameJa={order.raceDay.venueNameJa}
            locale={locale}
          />
        </p>
        <p className="text-base text-ink tabular-nums">
          {tStatus(order.status)}
          {' · '}
          {formatMoney(order.totalMinor, order.currency, locale)}
          {' · '}
          {formatRaceDate(order.raceDay.onDate, locale)}
        </p>
        <p className="text-sm text-muted" dir="auto">
          {t('buyerLine', {
            name: order.buyer.name ?? tShared('emptyDash'),
            email: order.buyer.email ?? tShared('emptyDash'),
          })}
        </p>
      </header>

      {order.demoProtected ? (
        <DemoReadOnlyNotice locale={locale} scope="order" />
      ) : null}

      <section aria-labelledby="order-refund-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
        <h2 id="order-refund-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('refundHeading')}
        </h2>
        <OrderRefundForm order={order} demoProtected={order.demoProtected} />
      </section>

      <OrderTicketsSection order={order} activeResaleByTicketId={activeResaleByTicketId} />
      <OrderAddOnsSection order={order} />
      <OrderInvoicesSection order={order} demoProtected={order.demoProtected} />
      <OrderRefundsSection order={order} demoProtected={order.demoProtected} />

      <section aria-labelledby="order-timeline-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
        <h2 id="order-timeline-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('timelineHeading')}
        </h2>
        <OrderTimeline events={order.timeline} />
      </section>
    </div>
  );
}
