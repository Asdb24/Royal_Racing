import { useTranslations } from 'next-intl';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { OrderPoller } from './order-poller';

export interface OrderStatusBannerProps {
  data: OrderPageData;
  locale: Locale;
  returning: boolean;
  fromDeclined: boolean;
}

export function OrderStatusBanner({
  data,
  locale,
  returning,
  fromDeclined,
}: OrderStatusBannerProps) {
  const t = useTranslations('orders');
  const tResaleBadge = useTranslations('resale.badge');
  const tResaleOrder = useTranslations('resale.market.order');
  const { order, hasDeclinedLatest, isLateOrMismatchRefund } = data;
  const isResale = order.resaleListingId != null;
  const showDeclined = order.status === 'pending' && (fromDeclined || hasDeclinedLatest);
  const showLateRefunded = order.status === 'refunded' && isLateOrMismatchRefund;
  const holdsTickets = order.status === 'paid' || order.status === 'partially_refunded';
  const noTicketsLeft = holdsTickets && order.items.length > 0 && order.items.every((item) => item.ticketStatus === 'cancelled');
  const showCancelledLate = order.status === 'cancelled' && isLateOrMismatchRefund;

  const badgeText = showLateRefunded
    ? t('status.late_refunded')
    : t(`status.${order.status}`);

  const bodyText = showDeclined
    ? t('statusBody.pendingDeclined')
    : showCancelledLate
      ? t('statusBody.cancelledLateRefund')
      : showLateRefunded
        ? isResale
          ? tResaleOrder('lateRefundedBody')
          : t('statusBody.late_refunded')
        : order.status === 'expired' && isResale
          ? tResaleOrder('expiredBody')
          : noTicketsLeft
            ? t('statusBody.noTicketsLeft')
            : t(`statusBody.${order.status}`);

  const isAlertTone =
    showDeclined || order.status === 'expired' || showLateRefunded || showCancelledLate;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`inline-flex items-center rounded-[4px] border px-3 py-1 text-sm font-semibold ${
            isAlertTone
              ? 'border-2 border-finish bg-surface text-finish'
              : order.status === 'paid'
                ? 'border-ink bg-ink text-paper'
                : 'border-ink bg-surface text-ink'
          }`}
        >
          {badgeText}
        </span>
        {isResale ? (
          <span className="inline-flex items-center rounded-[4px] border border-ink bg-mist px-3 py-1 text-[max(16px,0.9rem)] font-semibold text-ink">
            {tResaleBadge('orderTag')}
          </span>
        ) : null}
        <p className="text-sm text-muted">{t('demoNotice')}</p>
      </div>

      {order.status === 'pending' && returning && !fromDeclined ? (
        <OrderPoller refreshHref={`${localizedPath(locale, `/orders/${order.code}`)}?returning=1`} />
      ) : (
        <p className="max-w-[65ch] text-base text-ink">{bodyText}</p>
      )}

      <div className="flex flex-wrap gap-3 pt-1">
        {order.status === 'pending' ? (
          <Link
            href={`/checkout/${order.code}`}
            className={buttonClasses('primary')}
          >
            {showDeclined
              ? t('actions.retryPayment')
              : t('actions.continueCheckout')}
          </Link>
        ) : null}
        {holdsTickets && !noTicketsLeft ? (
          <Link href="/tickets" className={buttonClasses('primary')}>
            {t('actions.viewTickets')}
          </Link>
        ) : null}
        {noTicketsLeft ||
        order.status === 'expired' ||
        order.status === 'cancelled' ||
        order.status === 'refunded' ? (
          <Link
            href={isResale ? '/resale' : `/race-days/${order.raceDay.slug}`}
            className={buttonClasses('primary')}
          >
            {isResale ? tResaleOrder('browseResale') : t('actions.chooseSeatsAgain')}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
