import { useTranslations } from 'next-intl';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { splitTax } from '@/modules/invoicing';
import { OrderBundleAddOnDay, OrderBundleCancelAction, OrderBundleSummaryRow } from '@/ui/packages/order-bundle-helpers';
import { OrderResaleSummaryRow } from '@/ui/resale/market-order-helpers';
import { OrderDocuments } from './order-documents';
import { OrderStatusBanner } from './order-status-banner';
import { OrderTicketReveal } from './order-ticket-reveal';

export interface OrderStatusViewProps {
  data: OrderPageData;
  locale: Locale;
  returning: boolean;
  fromDeclined: boolean;
  viewerIsDemo?: boolean;
  viewerEmailVerified?: boolean;
  initialTransferBanner?: string;
  initialTransferKey?: string;
}

function formatTaxPercent(rateBps: number): string {
  const whole = Math.floor(rateBps / 100);
  const frac = rateBps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0+$/, '')}`;
}

export function OrderStatusView({
  data,
  locale,
  returning,
  fromDeclined,
  viewerIsDemo = false,
  viewerEmailVerified = true,
  initialTransferBanner,
  initialTransferKey,
}: OrderStatusViewProps) {
  const t = useTranslations('orders');
  const { order } = data;
  const venueTitle =
    locale === 'ja'
      ? (order.raceDay.venueNameJa ?? order.raceDay.venueNameEn)
      : order.raceDay.venueNameEn;
  const tax = splitTax(order.totalMinor, order.taxRateBps);

  return (
    <div className="space-y-8">
      <header className="border-b border-rule pb-6">
        <h1
          tabIndex={-1}
          className="text-[clamp(1.85rem,4vw,2.6rem)] font-semibold text-ink"
        >
          {t('heading', { code: order.code })}
        </h1>
        <div className="mt-4">
          <OrderStatusBanner
            data={data}
            locale={locale}
            returning={returning}
            fromDeclined={fromDeclined}
          />
        </div>
      </header>

      <section aria-labelledby="order-summary-heading" className="rounded-[6px] border border-rule bg-surface p-5">
        <h2 id="order-summary-heading" className="text-[1.2rem] font-semibold text-ink">
          {t('summaryHeading')}
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 min-[640px]:grid-cols-3">
          <div>
            <dt className="text-sm text-muted">{t('orderCodeLabel')}</dt>
            <dd className="font-mono text-base font-medium text-ink">{order.code}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t('raceDayLabel')}</dt>
            <dd className="text-base font-medium text-ink">
              {formatRaceDate(order.raceDay.onDate, locale)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t('venueLabel')}</dt>
            <dd className="text-base font-medium text-ink">{venueTitle}</dd>
          </div>
        </dl>
        <OrderBundleSummaryRow order={order} locale={locale} />
        <OrderResaleSummaryRow order={order} locale={locale} />

        {order.addOns.length > 0 ? (
          <div className="mt-5 border-t border-rule pt-4">
            <h3 className="text-base font-semibold text-ink">{t('addOnsHeading')}</h3>
            <ul className="mt-2 space-y-1.5 text-base">
              {order.addOns.map((ao) => {
                const name =
                  locale === 'ja' ? ao.nameJa : locale === 'vi' ? ao.nameVi : ao.nameEn;
                return (
                  <li
                    key={ao.raceDayAddOnId}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3"
                  >
                    <span className="min-w-0 text-ink">
                      {name} × {ao.quantity}
                      <OrderBundleAddOnDay isBundle={order.packageId != null} onDate={ao.onDate} locale={locale} />
                      {ao.cancelledAt ? ` (${t('addOnCancelled')})` : ''}
                    </span>
                    <span className="whitespace-nowrap text-right tabular-nums text-ink">
                      {formatMoney(ao.totalMinor, order.currency, locale)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-ink pt-4">
          <span className="min-w-0 text-[1.1rem] font-semibold text-ink">{t('totalLabel')}</span>
          <span
            data-testid="order-total-amount"
            className="whitespace-nowrap text-right text-[1.25rem] font-semibold tabular-nums text-ink"
          >
            {formatMoney(order.totalMinor, order.currency, locale)}
          </span>
        </div>
        <p className="mt-1 text-[max(16px,0.9rem)] text-muted">
          {t('taxIncludedNote', {
            tax: formatMoney(tax.taxMinor, order.currency, locale),
            rate: formatTaxPercent(order.taxRateBps),
          })}
        </p>
        <OrderBundleCancelAction order={order} />
      </section>

      <OrderTicketReveal
        data={data}
        locale={locale}
        shouldAnimateOnArrival={returning && order.status === 'paid'}
        viewerIsDemo={viewerIsDemo}
        viewerEmailVerified={viewerEmailVerified}
        initialTransferBanner={initialTransferBanner}
        initialTransferKey={initialTransferKey}
      />

      <OrderDocuments
        invoices={order.invoices}
        payments={order.payments}
        refunds={order.refunds}
        currency={order.currency}
        locale={locale}
      />
    </div>
  );
}
