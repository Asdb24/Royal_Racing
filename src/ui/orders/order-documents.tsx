import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatShortDate, viewerTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { OrderViewInvoice, OrderViewPayment, OrderViewRefund } from '@/modules/payments';
import { buttonClasses } from '@/ui/button';

function formatRefundDate(date: Date, locale: Locale): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: viewerTimeZone(locale),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return formatShortDate(`${y}-${m}-${d}`, locale);
}

export interface OrderDocumentsProps {
  invoices: readonly OrderViewInvoice[];
  payments: readonly OrderViewPayment[];
  refunds: readonly OrderViewRefund[];
  currency: 'USD' | 'JPY';
  locale: Locale;
}

export function OrderDocuments({
  invoices,
  payments,
  refunds,
  currency,
  locale,
}: OrderDocumentsProps) {
  const t = useTranslations('orders');

  return (
    <div className="space-y-8">
      <section aria-labelledby="order-documents-heading" className="border-t border-rule pt-6">
        <h2 id="order-documents-heading" className="text-[1.3rem] font-semibold text-ink">
          {t('documentsHeading')}
        </h2>
        <p className="mt-1 text-base text-muted">{t('documentsHint')}</p>

        {invoices.length === 0 ? (
          <p className="mt-3 text-base text-muted">{t('documentsEmpty')}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {invoices.map((inv) => {
              const label =
                inv.kind === 'adjustment'
                  ? t('downloadAdjustment', { number: inv.number })
                  : t('downloadInvoice', { number: inv.number });
              return (
                <li
                  key={inv.number}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-rule bg-surface p-4"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-base font-semibold text-ink">
                      {inv.number}
                    </p>
                    <p className="text-base tabular-nums text-muted">
                      {formatMoney(inv.totalMinor, inv.currency, locale)}
                    </p>
                  </div>
                  <a
                    href={`/api/invoices/${encodeURIComponent(inv.number)}?locale=${locale}`}
                    className={buttonClasses('quiet')}
                  >
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {refunds.length > 0 ? (
        <section aria-labelledby="order-refunds-heading" className="border-t border-rule pt-6">
          <h2 id="order-refunds-heading" className="text-[1.3rem] font-semibold text-ink">
            {t('refundsHeading')}
          </h2>
          <ul className="mt-3 divide-y divide-rule">
            {refunds.map((ref) => (
              <li
                key={ref.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-2.5 text-base"
              >
                <span className="min-w-0 text-ink">
                  {t(`refundReason.${ref.reason}`)} ·{' '}
                  <span className="text-base text-muted">
                    {t(`refundStatus.${ref.status}`)}
                  </span>
                  {ref.status === 'succeeded' ? (
                    <span className="ml-2 text-base text-muted tabular-nums">
                      ·{' '}
                      {ref.succeededAt
                        ? t('refundCompletedOn', { date: formatRefundDate(ref.succeededAt, locale) })
                        : t('refundNoTimeRecorded')}
                    </span>
                  ) : null}
                </span>
                <span className="whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                  {formatMoney(ref.amountMinor, currency, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {payments.length > 0 ? (
        <section aria-labelledby="order-payments-heading" className="border-t border-rule pt-6">
          <h2 id="order-payments-heading" className="text-[1.3rem] font-semibold text-ink">
            {t('paymentsHeading')}
          </h2>
          <ul className="mt-3 divide-y divide-rule">
            {payments.map((pay) => (
              <li
                key={pay.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-2.5 text-base"
              >
                <span className="min-w-0 text-ink">
                  {pay.gateway === 'simulator'
                    ? t('gatewaySimulator')
                    : t('gatewayStripe')}
                  {pay.cardBrand && pay.cardLast4
                    ? ` · ${t('cardEnding', { brand: pay.cardBrand, last4: pay.cardLast4 })}`
                    : ''}{' '}
                  ·{' '}
                  <span className="text-base text-muted">
                    {t(`paymentStatus.${pay.status}`)}
                  </span>
                </span>
                <span className="whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                  {formatMoney(pay.amountMinor, pay.currency, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
