import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { PackageSummary } from '@/modules/packages';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { formatDiscountPercent, localizedPackageName } from './package-format';

export function PackageList({
  packages,
  locale,
  headingLevel: Heading = 'h2',
}: {
  packages: readonly PackageSummary[];
  locale: Locale;
  headingLevel?: 'h2' | 'h3';
}) {
  const t = useTranslations('packages');

  if (packages.length === 0) {
    return (
      <section className="rounded-[8px] border border-rule bg-surface p-8">
        <h2 className="text-[1.4rem] font-semibold text-ink">{t('emptyTitle')}</h2>
        <p className="mt-2 max-w-[60ch] text-base text-muted">{t('emptyBody')}</p>
        <div className="mt-6">
          <Link href="/season" className={buttonClasses('primary')}>
            {t('emptyBrowseSeason')}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <Reveal as="ul" variant="rise" stagger className="list-none divide-y divide-rule border-y border-rule p-0">
      {packages.map((pkg) => {
        const name = localizedPackageName(pkg, locale);
        const percent = formatDiscountPercent(pkg.discountBps, locale);
        const dateRange =
          pkg.firstDate && pkg.lastDate
            ? t('dateRange', {
                first: formatShortDate(pkg.firstDate, locale),
                last: formatShortDate(pkg.lastDate, locale),
              })
            : null;
        return (
          <li
            key={pkg.id}
            className="flex flex-col items-start gap-4 py-6 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between"
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                {pkg.discountBps > 0 ? (
                  <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold text-ink">
                    {t('discountBadge', { percent })}
                  </span>
                ) : null}
                <span className="text-base text-muted tabular-nums">
                  {t('daysCount', { count: pkg.dayCount })}
                </span>
              </div>
              <Heading className="text-[1.4rem] font-semibold text-ink">{name}</Heading>
              <p className="text-base text-ink">
                <ProperName
                  nameEn={pkg.venueNameEn}
                  nameJa={locale === 'ja' ? pkg.venueNameJa : null}
                  layout="inline"
                  locale={locale}
                />
                {dateRange ? ` · ${dateRange}` : ''}
              </p>
              {pkg.minPriceMinor !== null ? (
                <p className="text-base font-medium text-ink tabular-nums">
                  {t('fromBundlePrice', {
                    price: formatMoney(pkg.minPriceMinor, pkg.currency, locale),
                  })}
                </p>
              ) : null}
            </div>
            <Link
              href={`/packages/${pkg.slug}`}
              transitionTypes={['nav-forward']}
              className={buttonClasses('primary')}
            >
              {t('viewBundleLink')}
              {' '}
              <span className="sr-only">{name}</span>
            </Link>
          </li>
        );
      })}
    </Reveal>
  );
}
