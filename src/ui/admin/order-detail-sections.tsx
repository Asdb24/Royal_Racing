import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { AdminOrderDetail } from '@/modules/admin';

export function OrderTicketsSection({ order }: { order: AdminOrderDetail }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');
  const tStand = useTranslations('admin.stands');
  const tShared = useTranslations('admin.shared');

  return (
    <section aria-labelledby="order-tickets-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="order-tickets-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('ticketsHeading', { count: order.tickets.length })}
      </h2>
      {order.tickets.length === 0 ? (
        <p className="text-base text-muted">{t('noTickets')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule p-0">
          {order.tickets.map((ticket) => (
            <li key={ticket.id} className="flex flex-wrap items-baseline justify-between gap-3 py-3 text-base">
              <div className="min-w-0">
                <span className="font-semibold text-ink tabular-nums">{ticket.code}</span>
                {' · '}
                <span className="text-ink">{tStand(ticket.standCode)}</span>
                {ticket.standKind === 'reserved' ? ` ${ticket.row}${ticket.number}` : ''}
                <p className="text-[0.9rem] text-muted" dir="auto">
                  {t(`ticketStatus.${ticket.status}` as 'ticketStatus.valid')}
                  {ticket.admittedGate
                    ? ` · ${t('checkedInBadge', {
                        gate: ticket.admittedGate,
                        staff: ticket.admittedStaffName ?? tShared('emptyDash'),
                      })}`
                    : ''}
                </p>
              </div>
              <span className="font-medium text-ink tabular-nums">
                {formatMoney(ticket.priceMinor, order.currency, locale)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function OrderAddOnsSection({ order }: { order: AdminOrderDetail }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');
  if (order.addOns.length === 0) return null;

  return (
    <section aria-labelledby="order-addons-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="order-addons-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('addOnsHeading')}
      </h2>
      <ul className="list-none divide-y divide-rule p-0">
        {order.addOns.map((ao) => (
          <li key={ao.id} className="flex flex-wrap items-baseline justify-between gap-3 py-3 text-base">
            <span className="text-ink">
              {locale === 'ja' ? ao.nameJa : locale === 'vi' ? ao.nameVi : ao.nameEn}
              {` × ${ao.quantity}`}
              {ao.cancelledAt ? ` (${t('cancelledTag')})` : ''}
            </span>
            <span className="font-medium text-ink tabular-nums">
              {formatMoney(ao.totalMinor, order.currency, locale)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OrderInvoicesSection({ order }: { order: AdminOrderDetail }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');

  return (
    <section aria-labelledby="order-invoices-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="order-invoices-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('invoicesHeading')}
      </h2>
      {order.invoices.length === 0 ? (
        <p className="text-base text-muted">{t('noInvoices')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule p-0">
          {order.invoices.map((inv) => (
            <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-base">
              <span className="tabular-nums text-ink">
                {inv.number} · {t(`invoiceKind.${inv.kind}` as 'invoiceKind.invoice')} ·{' '}
                {formatMoney(inv.totalMinor, inv.currency, locale)}
              </span>
              <a
                href={`/api/invoices/${encodeURIComponent(inv.number)}?locale=${locale}`}
                aria-label={`${t('downloadPdf')} ${inv.number}`}
                className="inline-flex min-h-[44px] items-center font-medium text-ink underline hover:text-turf"
              >
                {t('downloadPdf')}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function OrderRefundsSection({ order }: { order: AdminOrderDetail }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');
  const tRecovery = useTranslations('admin.recovery');

  return (
    <section aria-labelledby="order-refunds-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="order-refunds-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('refundsHeading')}
      </h2>
      {order.refunds.length === 0 ? (
        <p className="text-base text-muted">{t('noRefunds')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule p-0">
          {order.refunds.map((ref) => (
            <li key={ref.id} className="flex flex-col gap-1 py-3 text-base">
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span className="font-semibold text-ink">
                  {formatMoney(ref.amountMinor, ref.currency, locale)} · {t(`refundStatus.${ref.status}` as 'refundStatus.queued')}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[0.9rem] text-muted">{tRecovery(`refundReasons.${ref.reason}` as 'refundReasons.admin')}</span>
                  {ref.status === 'failed' ? (
                    <Link
                      href={`/admin/recovery?refundId=${ref.id}#refund-${ref.id}`}
                      aria-label={`${t('openInRecovery')} #${ref.id}`}
                      className="inline-flex min-h-[44px] items-center rounded-[6px] border border-finish bg-surface px-3 text-[0.9rem] font-medium text-finish underline hover:bg-mist"
                    >
                      {t('openInRecovery')}
                    </Link>
                  ) : null}
                </div>
              </div>
              {ref.status === 'succeeded' ? (
                <p className="text-base text-muted tabular-nums">
                  {t('refundSucceededAtLabel')}:{' '}
                  {ref.succeededAt
                    ? `${ref.succeededAt.toISOString().replace('T', ' ').slice(0, 19)} UTC`
                    : t('noTimeRecorded')}
                </p>
              ) : null}
              {ref.lastFailedAt ? (
                <p className="text-base text-muted tabular-nums">
                  {t('refundFailedAtLabel')}:{' '}
                  {`${ref.lastFailedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC`}
                </p>
              ) : ref.status === 'failed' ? (
                <p className="text-base text-muted">
                  {t('refundFailedAtLabel')}: {t('noTimeRecorded')}
                </p>
              ) : null}
              {ref.note ? (
                <p className="break-words text-[0.9rem] text-muted" dir="auto">
                  {t('internalNotePrefix')}: {ref.note}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
