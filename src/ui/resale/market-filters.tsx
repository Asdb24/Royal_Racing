import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { ResaleFilterOptions, ResaleSort } from '@/modules/resale';
import { Button, buttonClasses } from '@/ui/button';
import { buildStandFilterOptions } from './market-format';

export interface MarketFiltersProps {
  filterOptions: ResaleFilterOptions;
  raceDayParam?: string;
  selectedRaceDayId?: number;
  standParam?: string;
  sort: ResaleSort;
  hasActiveFilters: boolean;
  locale: Locale;
}

export function MarketFilters({
  filterOptions,
  raceDayParam,
  selectedRaceDayId,
  standParam,
  sort,
  hasActiveFilters,
  locale,
}: MarketFiltersProps) {
  const t = useTranslations('resale.market.filter');
  const tStands = useTranslations('common.course.stands');
  const idPrefix = `rr-resale-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const standOptions = buildStandFilterOptions(
    filterOptions,
    selectedRaceDayId,
    locale,
    (code) => tStands(code),
  );

  return (
    <form
      key={`${raceDayParam ?? ''}|${standParam ?? ''}|${sort}`}
      method="get"
      action={localizedPath(locale, '/resale')}
      role="search"
      aria-label={t('heading')}
      className="border-y border-rule py-5"
    >
      <div className="grid grid-cols-1 gap-4 min-[640px]:grid-cols-2 min-[900px]:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-day`} className="text-[max(16px,0.9rem)] font-medium text-ink">
            {t('raceDay')}
          </label>
          <select
            id={`${idPrefix}-day`}
            name="raceDay"
            defaultValue={raceDayParam ?? ''}
            className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink"
          >
            <option value="">{t('allRaceDays')}</option>
            {filterOptions.raceDays.map((day) => {
              const name = locale === 'ja' && day.raceNameJa ? day.raceNameJa : day.raceNameEn;
              return (
                <option key={day.id} value={day.slug}>
                  {formatShortDate(day.onDate, locale)} · {name}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-stand`} className="text-[max(16px,0.9rem)] font-medium text-ink">
            {t('stand')}
          </label>
          <select
            id={`${idPrefix}-stand`}
            name="stand"
            defaultValue={standParam ?? ''}
            className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink"
          >
            <option value="">{t('allStands')}</option>
            {standOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-sort`} className="text-[max(16px,0.9rem)] font-medium text-ink">
            {t('sort')}
          </label>
          <select
            id={`${idPrefix}-sort`}
            name="sort"
            defaultValue={sort}
            className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink"
          >
            <option value="price_asc">{t('sortPrice')}</option>
            <option value="recent">{t('sortRecent')}</option>
          </select>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="quiet" className="min-h-[48px]">
          {t('apply')}
        </Button>
        {hasActiveFilters ? (
          <Link href="/resale" className={buttonClasses('quiet')}>
            {t('reset')}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
