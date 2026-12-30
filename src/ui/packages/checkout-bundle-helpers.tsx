'use client';

import { useTranslations } from 'next-intl';
import type { CheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatShortDate } from '@/lib/dates';
import { localizedPackageName } from './package-format';

export function CheckoutBundleHeader({
  order,
  locale,
}: {
  order: CheckoutPageData['order'];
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
  const dates = [...new Set(order.items.map((i) => i.onDate).filter((d): d is string => Boolean(d)))]
    .sort()
    .map((d) => formatShortDate(d, locale))
    .join(locale === 'ja' ? '、' : ', ');

  return (
    <p className="mb-3 text-base font-medium text-ink">
      <span className="mr-2 inline-flex rounded-[4px] border border-ink bg-mist px-2 py-0.5 text-[max(16px,0.9rem)] font-semibold">
        {t('bundleOrderLabel')}
      </span>
      <span>{name}</span>
      {dates ? <span className="text-muted"> ({dates})</span> : null}
    </p>
  );
}

export function CheckoutItemDayLabel({
  isBundle,
  onDate,
  locale,
}: {
  isBundle: boolean;
  onDate: string;
  locale: Locale;
}) {
  if (!isBundle) return null;
  return <span className="mr-2 text-muted tabular-nums">{formatRaceDate(onDate, locale)} ·</span>;
}

export function CheckoutAddOnDayLabel({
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
    <span className="font-medium text-ink">
      {t('addOnForDay', { date: formatShortDate(onDate, locale) })} ·{' '}
    </span>
  );
}

export function CheckoutBundlePolicyNote({ isBundle }: { isBundle: boolean }) {
  const t = useTranslations('packages');
  if (!isBundle) return null;
  return <p className="mt-2 text-base font-medium text-ink">{t('bundlePolicyNote')}</p>;
}
