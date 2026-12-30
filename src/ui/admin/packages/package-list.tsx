import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { PackageAdminRow } from '@/modules/packages';
import { buttonClasses } from '@/ui/button';
import { formatDiscountPercent, localizedPackageName } from '@/ui/packages/package-format';
import { AdminProperName } from '../admin-proper-name';

export function AdminPackageList({
  packages,
  isDemoAdmin,
  locale,
}: {
  packages: readonly PackageAdminRow[];
  isDemoAdmin: boolean;
  locale: Locale;
}) {
  const t = useTranslations('admin.packages');

  if (packages.length === 0) {
    return (
      <p className="rounded-[6px] border border-rule bg-surface p-6 text-base text-muted">
        {t('emptyList')}
      </p>
    );
  }

  return (
    <ul className="list-none divide-y divide-rule border-y border-rule p-0">
      {packages.map((pkg) => {
        const name = localizedPackageName(pkg, locale);
        const readOnly = isDemoAdmin && !pkg.isDemo;
        const linkText = readOnly ? t('viewLink') : t('manageLink');
        const ariaLabel = readOnly
          ? t('viewItemAria', { name })
          : t('editItemAria', { name });
        return (
          <li
            key={pkg.id}
            className="flex flex-wrap items-center justify-between gap-4 py-5"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold text-ink">
                  {t(`status.${pkg.status}`)}
                </span>
                {pkg.isDemo ? (
                  <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-surface px-2.5 py-0.5 text-[max(16px,0.9rem)] text-ink">
                    {t('demoBadge')}
                  </span>
                ) : isDemoAdmin ? (
                  <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-surface px-2.5 py-0.5 text-[max(16px,0.9rem)] text-muted">
                    {t('realReadOnlyBadge')}
                  </span>
                ) : null}
              </div>
              <h2 className="text-[1.25rem] font-semibold text-ink">{name}</h2>
              <p className="text-base text-muted tabular-nums">
                <AdminProperName
                  nameEn={pkg.venueNameEn}
                  nameJa={pkg.venueNameJa}
                  locale={locale}
                />
                {' · '}
                {t('daysSummary', { count: pkg.dayCount })}
                {' · '}
                {t('discountSummary', { percent: formatDiscountPercent(pkg.discountBps, locale) })}
              </p>
            </div>
            <Link
              href={`/admin/packages/${pkg.slug}`}
              aria-label={ariaLabel}
              className={buttonClasses('quiet')}
            >
              {linkText}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
