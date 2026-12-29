import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { OrderTimelineEvent } from '@/modules/admin';

function formatUtcDateTime(date: Date): string {
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function localizeEventDetail(
  event: OrderTimelineEvent,
  t: ReturnType<typeof useTranslations<'admin.orderDetail'>>,
  tRecovery: ReturnType<typeof useTranslations<'admin.recovery'>>,
): string {
  if (
    event.kind === 'refund_created' ||
    event.kind === 'refund_failed' ||
    event.kind === 'refund_succeeded'
  ) {
    const reason = tRecovery(`refundReasons.${event.detail}` as 'refundReasons.admin');
    if (event.kind === 'refund_created' && event.status) {
      return `${reason} · ${t(`refundStatus.${event.status}` as 'refundStatus.queued')}`;
    }
    return reason;
  }
  if (event.kind === 'ticket_checked_in' && event.status) {
    const suffix = ` (${event.status})`;
    const base = event.detail.endsWith(suffix) ? event.detail.slice(0, -suffix.length) : event.detail;
    return `${base} (${t(`checkInResult.${event.status}` as 'checkInResult.admitted')})`;
  }
  return event.detail;
}

export function OrderTimeline({ events }: { events: readonly OrderTimelineEvent[] }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');
  const tRecovery = useTranslations('admin.recovery');

  if (events.length === 0) {
    return <p className="text-base text-muted">{t('noTimeline')}</p>;
  }

  return (
    <ol className="list-none divide-y divide-rule p-0">
      {events.map((event, idx) => (
        <li
          key={`${event.kind}-${event.at ? event.at.toISOString() : 'none'}-${idx}`}
          className="grid grid-cols-1 gap-1 py-3 min-[768px]:grid-cols-[14rem_minmax(0,1fr)_auto] min-[768px]:items-baseline min-[768px]:gap-4"
        >
          {event.at ? (
            <time
              dateTime={event.at.toISOString()}
              className="text-base text-muted tabular-nums"
            >
              {formatUtcDateTime(event.at)}
            </time>
          ) : (
            <span className="text-base text-muted">{t('noTimeRecorded')}</span>
          )}
          <div className="min-w-0">
            <span className="font-medium text-ink">
              {t(`timelineEvents.${event.kind}` as 'timelineEvents.order_held')}
            </span>
            <span className="break-words text-base text-muted">
              {' · '}
              {localizeEventDetail(event, t, tRecovery)}
            </span>
          </div>
          {typeof event.amountMinor === 'number' && event.currency ? (
            <span className="text-base font-semibold text-ink tabular-nums">
              {formatMoney(event.amountMinor, event.currency, locale)}
            </span>
          ) : (
            <span />
          )}
        </li>
      ))}
    </ol>
  );
}
