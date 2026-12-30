import { useTranslations } from 'next-intl';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatShortDate } from '@/lib/dates';
import { buttonClasses } from '@/ui/button';
import { localizedPackageName } from './package-format';

export function OrderBundleSummaryRow({
  order,
  locale,
}: {
  order: OrderPageData['order'];
  locale: Locale;
}) {
  const t = useTranslations('packages');
  if (order.packageId == null) return null;
  const name =
    order.packageNameEn && order.packageNameJa && order.packageNameVi
      ? localizedPackageName(
          { nameEn: order.packageNameEn, nameJa: order.packageNameJa, nameVi: order.packageNameVi },
          locale,
        )
      : t('bundleOrderLabel');
  const dates = [...new Set(order.items.map((i) => i.onDate).filter((d): d is string => Boolean(d)))].sort();
  const formattedDates = dates
    .map((d) => formatShortDate(d, locale))
    .join(locale === 'ja' ? '、' : ', ');

  return (
    <div className="mt-4 border-t border-rule pt-4">
      <p className="text-base font-semibold text-ink">
        {t('bundleOrderLabel')}: {name}
      </p>
      <p className="mt-1 text-base text-muted">
        {t('bundleDaysSummary', { count: dates.length, days: formattedDates })}
      </p>
    </div>
  );
}

export function OrderBundleAddOnDay({
  isBundle,
  onDate,
  locale,
}: {
  isBundle: boolean;
  onDate: string;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  if (!isBundle) return null;
  return (
    <span className="text-muted">
      {' '}
      ({t('addOnForDay', { date: formatShortDate(onDate, locale) })})
    </span>
  );
}

export function OrderBundleCancelAction({
  order,
}: {
  order: OrderPageData['order'];
}) {
  const t = useTranslations('packages');
  const hasCancelable =
    order.packageId != null &&
    (order.status === 'paid' || order.status === 'partially_refunded') &&
    order.items.some((i) => i.ticketStatus === 'valid');
  if (!hasCancelable) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
      <p className="text-base text-muted">{t('bundlePolicyNote')}</p>
      <Link
        href={`/tickets/bundle/${encodeURIComponent(order.code)}/cancel`}
        className={buttonClasses('quiet')}
      >
        {t('cancelWholeButton')}
      </Link>
    </div>
  );
}

export function resolveOrderItemRaceTitle(
  data: OrderPageData,
  raceDayId: number,
  locale: Locale,
): string {
  const byDay = data.raceNamesByDay?.[raceDayId];
  if (byDay) {
    return locale === 'ja' ? (byDay.ja ?? byDay.en) : byDay.en;
  }
  return locale === 'ja' ? (data.raceNameJa ?? data.raceNameEn) : data.raceNameEn;
}

export function OrderTicketDayLine({
  onDate,
  venueTitle,
  locale,
}: {
  onDate: string | undefined;
  venueTitle: string;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  if (!onDate) {
    return <p className="text-[max(16px,0.9rem)] text-muted">{venueTitle}</p>;
  }
  return (
    <p className="text-[max(16px,0.9rem)] text-muted">
      {t('ticketDayVenue', { date: formatRaceDate(onDate, locale), venue: venueTitle })}
    </p>
  );
}

export function OrderBundleTicketLine({
  isBundle,
  orderCode,
  status,
}: {
  isBundle: boolean;
  orderCode: string;
  status: string;
}) {
  const t = useTranslations('packages');
  if (!isBundle || status !== 'valid') return null;
  return (
    <p className="text-[max(16px,0.9rem)] text-muted">
      {t('ticketCannotTransferOrCancelAlone')}{' '}
      <Link
        href={`/tickets/bundle/${encodeURIComponent(orderCode)}/cancel`}
        className="inline-flex min-h-[44px] items-center font-medium text-ink underline underline-offset-4 hover:text-turf"
      >
        {t('cancelWholeLink')}
      </Link>
    </p>
  );
}
