'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedHref } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { PackageDetail, PackageStandOption } from '@/modules/packages';
import { buttonClasses } from '@/ui/button';
import { SubmitButton } from '@/ui/submit-button';
import { computeSavingsMinor, isBundleOnSale } from './package-format';

export function PackageSummaryPanel({
  detail,
  activeStand,
  selectedCount,
  holdMinutes,
  viewerState,
  demoMismatch,
  isPending,
  locale,
}: {
  detail: PackageDetail;
  activeStand: PackageStandOption | null;
  selectedCount: number;
  holdMinutes: number;
  viewerState: 'guest' | 'unverified' | 'verified';
  demoMismatch: boolean;
  isPending: boolean;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  const isClosed = !isBundleOnSale(detail);
  const totalMinor = activeStand ? activeStand.totalDiscountedMinor * selectedCount : 0;
  const originalMinor = activeStand ? activeStand.totalOriginalMinor * selectedCount : 0;
  const savingsMinor = computeSavingsMinor(originalMinor, totalMinor);

  return (
    <aside
      aria-labelledby="bundle-summary-heading"
      className="space-y-4 rounded-[6px] border border-rule bg-surface p-5 min-[1024px]:sticky min-[1024px]:top-24"
    >
      <h2 id="bundle-summary-heading" className="text-[1.25rem] font-semibold text-ink">
        {t('summaryHeading')}
      </h2>

      {selectedCount === 0 ? (
        <p className="text-base text-muted">{t('summaryEmpty')}</p>
      ) : (
        <div className="space-y-2">
          <dl className="space-y-2 text-base tabular-nums">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted">{t('summarySelectedCount', { count: selectedCount })}</dt>
              <dd className="text-ink">{t('summaryDaysCount', { count: detail.days.length })}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t border-ink pt-3 text-[1.2rem] font-semibold">
              <dt className="text-ink">{t('summaryTotal')}</dt>
              <dd className="text-ink">{formatMoney(totalMinor, detail.currency, locale)}</dd>
            </div>
          </dl>
          {savingsMinor > 0 ? (
            <p className="text-base font-medium text-turf">
              {t('summarySavings', { amount: formatMoney(savingsMinor, detail.currency, locale) })}
            </p>
          ) : null}
        </div>
      )}

      <p className="text-base text-muted">{t('summaryWhatNext', { minutes: holdMinutes })}</p>

      {isClosed ? (
        <p className="rounded-[6px] border border-field bg-mist p-3 text-base text-ink">
          {t('closedBanner')}
        </p>
      ) : demoMismatch ? (
        <p className="rounded-[6px] border border-field bg-mist p-3 text-base text-ink">
          {t('demoAccountMismatch')}
        </p>
      ) : viewerState === 'guest' ? (
        <div className="space-y-2">
          <p className="text-base text-muted">{t('signInHint')}</p>
          <Link
            href={`/sign-in?next=${encodeURIComponent(
              localizedHref(
                locale,
                `/packages/${detail.slug}${activeStand ? `?stand=${encodeURIComponent(activeStand.code)}` : ''}`,
              ),
            )}`}
            className={`${buttonClasses('primary')} w-full`}
          >
            {t('signInToBook')}
          </Link>
        </div>
      ) : viewerState === 'unverified' ? (
        <div className="space-y-2">
          <p className="text-base text-muted">{t('verifyHint')}</p>
          <Link href="/verify" className={`${buttonClasses('primary')} w-full`}>
            {t('verifyEmailToBook')}
          </Link>
        </div>
      ) : (
        <SubmitButton pending={isPending} pendingLabel={t('holdingButton')} className="w-full">
          {t('holdButton')}
        </SubmitButton>
      )}
    </aside>
  );
}
