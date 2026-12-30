import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { RaceDayPackageBanner } from '@/modules/packages';
import { buttonClasses } from '@/ui/button';
import { formatDayDatesList, formatDiscountPercent, localizedPackageName } from './package-format';

export function RaceDayBundleBanner({
  bundles,
  locale,
}: {
  bundles: readonly RaceDayPackageBanner[];
  locale: Locale;
}) {
  const t = useTranslations('packages');
  if (bundles.length === 0) return null;

  return (
    <section
      aria-labelledby="race-day-bundles-heading"
      className="mt-10 border-y border-rule py-6"
    >
      <h2 id="race-day-bundles-heading" className="text-[1.25rem] font-semibold text-ink">
        {t('bannerHeading')}
      </h2>
      <ul className="mt-3 list-none divide-y divide-rule p-0">
        {bundles.map((bundle) => {
          const name = localizedPackageName(bundle, locale);
          const daysText = formatDayDatesList(bundle.days, locale);
          const percent = formatDiscountPercent(bundle.discountBps, locale);
          const hasPrice =
            bundle.minDiscountedMinor !== null && bundle.maxSavingsMinor !== null;
          return (
            <li
              key={bundle.id}
              className="flex flex-col items-start gap-4 py-3 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between"
            >
              <p className="min-w-0 flex-1 text-base text-ink">
                {hasPrice && bundle.maxSavingsMinor === 0
                  ? t('bannerLineNoDiscount', {
                      name,
                      days: daysText,
                      price: formatMoney(bundle.minDiscountedMinor!, bundle.currency, locale),
                    })
                  : hasPrice
                    ? t('bannerLine', {
                        name,
                        days: daysText,
                        price: formatMoney(bundle.minDiscountedMinor!, bundle.currency, locale),
                        savings: formatMoney(bundle.maxSavingsMinor!, bundle.currency, locale),
                        percent,
                      })
                    : t('bannerLineNoPrice', { name, days: daysText, percent })}
              </p>
              <Link
                href={`/packages/${bundle.slug}`}
                transitionTypes={['nav-forward']}
                className={buttonClasses('quiet')}
              >
                {t('bannerCta')}
                {' '}
                <span className="sr-only">{name}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
