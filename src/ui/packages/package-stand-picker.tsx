import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { standNameKey, type TrackDirection } from '@/lib/stand-names';
import type { PackageDetail, PackageReservedStandCode } from '@/modules/packages';
import { computeSavingsMinor, formatDiscountPercent } from './package-format';

export function PackageStandPicker({
  detail,
  activeStandCode,
  direction,
  locale,
}: {
  detail: PackageDetail;
  activeStandCode: PackageReservedStandCode | null;
  direction: TrackDirection;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  const tCourse = useTranslations('common.course');
  const dayDateById = new Map(detail.days.map((d) => [d.raceDayId, d.onDate]));
  const percent = formatDiscountPercent(detail.discountBps, locale);

  return (
    <section aria-labelledby="bundle-stands-heading" className="mt-8 border-t border-rule pt-8">
      <h2 id="bundle-stands-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('standHeading')}
      </h2>
      <p className="mt-1.5 max-w-[65ch] text-base text-muted">{t('standIntro')}</p>

      <div className="mt-4 grid grid-cols-1 gap-4 min-[768px]:grid-cols-3">
        {detail.stands.map((stand) => {
          const isActive = stand.code === activeStandCode;
          const standName = tCourse(standNameKey(stand.code, direction));
          const savings = computeSavingsMinor(stand.totalOriginalMinor, stand.totalDiscountedMinor);
          return (
            <Link
              key={stand.standId}
              href={`/packages/${detail.slug}?stand=${stand.code}#bundle-seats-heading`}
              aria-current={isActive ? 'true' : undefined}
              className={`flex min-h-[44px] flex-col justify-between gap-3 rounded-[6px] border p-5 no-underline transition-[border-color,background-color] duration-[var(--motion-fast)] motion-reduce:transition-none ${
                isActive
                  ? 'border-2 border-ink bg-mist text-ink'
                  : 'border-field bg-surface text-ink hover:bg-mist'
              }`}
            >
              <div className="space-y-1">
                <p className="text-[1.15rem] font-semibold text-ink">{standName}</p>
                <p className="text-base text-muted">
                  {stand.covered ? t('standCovered') : t('standOpenAir')}
                </p>
              </div>
              <div className="space-y-1 border-t border-rule pt-3 text-base tabular-nums">
                {stand.perDay.map((entry) => (
                  <p key={entry.raceDayId} className="text-muted">
                    {t('standPerDay', {
                      date: formatShortDate(dayDateById.get(entry.raceDayId) ?? '', locale),
                      price: formatMoney(entry.discountedPriceMinor, stand.currency, locale),
                    })}
                  </p>
                ))}
                <p className="pt-1 font-semibold text-ink">
                  {t('standTotal', {
                    price: formatMoney(stand.totalDiscountedMinor, stand.currency, locale),
                  })}
                </p>
                {savings > 0 ? (
                  <>
                    <p className="text-muted line-through">
                      {t('standOriginalTotal', {
                        price: formatMoney(stand.totalOriginalMinor, stand.currency, locale),
                      })}
                    </p>
                    <p className="font-medium text-turf">
                      {t('standSavings', {
                        amount: formatMoney(savings, stand.currency, locale),
                        percent,
                      })}
                    </p>
                  </>
                ) : null}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
