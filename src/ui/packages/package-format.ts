import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { PackageDayInfo, PackageDetail } from '@/modules/packages';

/** One day off sale stops the whole bundle, because every ticket covers all of its days. */
export function isBundleOnSale(detail: {
  status: PackageDetail['status'];
  days: ReadonlyArray<Pick<PackageDayInfo, 'status'>>;
}): boolean {
  return detail.status === 'on_sale' && detail.days.length > 0 && detail.days.every((day) => day.status === 'on_sale');
}

export function localizedPackageName(
  pkg: { nameEn: string; nameJa: string; nameVi: string },
  locale: Locale,
): string {
  if (locale === 'ja') return pkg.nameJa;
  if (locale === 'vi') return pkg.nameVi;
  return pkg.nameEn;
}

export function localizedPackageDescription(
  pkg: { descriptionEn: string; descriptionJa: string; descriptionVi: string },
  locale: Locale,
): string {
  if (locale === 'ja') return pkg.descriptionJa;
  if (locale === 'vi') return pkg.descriptionVi;
  return pkg.descriptionEn;
}

export function formatDiscountPercent(discountBps: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(discountBps / 100);
}

export function computeSavingsMinor(originalMinor: number, discountedMinor: number): number {
  return Math.max(0, originalMinor - discountedMinor);
}

export function formatDayDatesList(
  days: ReadonlyArray<Pick<PackageDayInfo, 'onDate'>>,
  locale: Locale,
): string {
  const sep = locale === 'ja' ? '、' : ', ';
  return days.map((d) => formatShortDate(d.onDate, locale)).join(sep);
}

export function dayLabelById(
  days: ReadonlyArray<Pick<PackageDayInfo, 'raceDayId' | 'onDate'>>,
  raceDayIds: readonly number[],
  locale: Locale,
): string {
  const byId = new Map(days.map((d) => [d.raceDayId, d.onDate]));
  const sep = locale === 'ja' ? '、' : ', ';
  return raceDayIds
    .map((id) => {
      const onDate = byId.get(id);
      return onDate ? formatShortDate(onDate, locale) : `#${id}`;
    })
    .join(sep);
}
