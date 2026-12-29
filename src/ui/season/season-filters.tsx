import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatMonthHeading } from '@/lib/dates';
import type { SeasonRegionOption } from '@/lib/season-data';
import {
  countActiveAdvancedFilters,
  hasActiveSeasonFilters,
  type SeasonQueryParams,
} from '@/lib/season-params';
import { Button, buttonClasses } from '@/ui/button';
import { formatRegion } from '@/ui/courses/region-names';
import { FilterFocusLink } from '@/ui/filter-focus-link';
import { SeasonDisciplineGuide } from './season-discipline-guide';
import { SeasonFormEnhancer } from './season-form-enhancer';
import { SeasonResponsiveDetails } from './season-responsive-details';

export interface SeasonFiltersProps {
  params: SeasonQueryParams;
  activeSeason: number;
  regions: readonly SeasonRegionOption[];
}

function buildMonthOptions(season: number, locale: Locale) {
  return Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const padded = String(month).padStart(2, '0');
    return {
      value: String(month),
      label: formatMonthHeading(`${season}-${padded}`, locale),
    };
  });
}

function FilterSelectField({
  id,
  name,
  label,
  value,
  allLabel,
  options,
}: {
  id: string;
  name: string;
  label: string;
  value?: string;
  allLabel: string;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[0.95rem] font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        name={name}
        defaultValue={value ?? ''}
        className="min-h-[46px] w-full rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
      >
        <option value="">{allLabel}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function toControlValues(params: SeasonQueryParams): Record<string, string> {
  return {
    q: params.q ?? '',
    country: params.country ?? '',
    region: params.region ?? '',
    month: params.month === undefined ? '' : String(params.month),
    grade: params.grade ?? '',
    discipline: params.discipline ?? '',
    surface: params.surface ?? '',
  };
}

function toNavSignature(params: SeasonQueryParams, activeSeason: number): string {
  return JSON.stringify({
    ...toControlValues(params),
    season: String(activeSeason),
    view: params.view === 'all' ? 'all' : '',
    page: String(params.page),
  });
}

export function SeasonFilters({ params, activeSeason, regions }: SeasonFiltersProps) {
  const t = useTranslations('season');
  const tFilter = useTranslations('common.filter');
  const tTerm = useTranslations('common.term.terms');
  const locale = useLocale() as Locale;
  const idPrefix = `rr-sf-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const listedLabel = tTerm('listed.label');
  const active = hasActiveSeasonFilters(params);
  const advancedCount = countActiveAdvancedFilters(params);
  const fullView = params.view === 'all';
  const resetHref = fullView
    ? `/season?season=${activeSeason}&view=all`
    : `/season?season=${activeSeason}`;

  const regionOptions = (
    params.country ? regions.filter((r) => r.country === params.country) : regions
  ).map((r) => {
    const label = formatRegion(r.region, locale);
    return {
      value: r.region,
      label: params.country ? label : `${label} (${t(`countries.${r.country}`)})`,
    };
  });

  const summaryLabel =
    advancedCount > 0
      ? t('filters.toggleWithCount', { count: advancedCount })
      : t('filters.toggle');

  return (
    <SeasonFormEnhancer
      values={toControlValues(params)}
      navSignature={toNavSignature(params, activeSeason)}
      regions={regions}
    >
      <form
        method="get"
        action={localizedPath(locale, '/season')}
        role="search"
        aria-label={t('filters.heading')}
        className="space-y-3"
      >
        <input type="hidden" name="season" value={String(activeSeason)} />
        {fullView ? <input type="hidden" name="view" value="all" /> : null}

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor={`${idPrefix}-q`} className="mb-1 block text-[0.95rem] font-medium text-ink">
              {t('filters.search')}
            </label>
            <input
              id={`${idPrefix}-q`}
              type="search"
              name="q"
              defaultValue={params.q ?? ''}
              placeholder={t('filters.searchPlaceholder')}
              className="min-h-[46px] w-full rounded-[6px] border border-field bg-surface px-3 text-base text-ink placeholder:text-muted"
            />
          </div>
          <Button type="submit" variant="primary" className="min-h-[46px] shrink-0 px-4 text-base">
            {t('filters.searchButton')}
          </Button>
        </div>

        <SeasonResponsiveDetails summaryLabel={summaryLabel}>
          <div className="mt-3 space-y-3 border-t border-rule pt-3 min-[1024px]:mt-2 min-[1024px]:pt-3">
            <FilterSelectField
              id={`${idPrefix}-country`}
              name="country"
              label={t('filters.country')}
              value={params.country}
              allLabel={tFilter('all')}
              options={[
                { value: 'US', label: t('countries.US') },
                { value: 'JP', label: t('countries.JP') },
              ]}
            />
            <FilterSelectField
              id={`${idPrefix}-region`}
              name="region"
              label={t('filters.region')}
              value={params.region}
              allLabel={tFilter('all')}
              options={regionOptions}
            />
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
              <FilterSelectField
                id={`${idPrefix}-month`}
                name="month"
                label={t('filters.month')}
                value={params.month !== undefined ? String(params.month) : undefined}
                allLabel={tFilter('all')}
                options={buildMonthOptions(activeSeason, locale)}
              />
              <FilterSelectField
                id={`${idPrefix}-grade`}
                name="grade"
                label={t('filters.grade')}
                value={params.grade}
                allLabel={tFilter('all')}
                options={[
                  { value: 'G1', label: 'G1' },
                  { value: 'G2', label: 'G2' },
                  { value: 'G3', label: 'G3' },
                  { value: 'L', label: listedLabel },
                  { value: 'ungraded', label: t('grades.ungraded') },
                ]}
              />
            </div>
            <FilterSelectField
              id={`${idPrefix}-discipline`}
              name="discipline"
              label={t('filters.discipline')}
              value={params.discipline}
              allLabel={tFilter('all')}
              options={[
                { value: 'gallop', label: t('disciplines.gallop') },
                { value: 'harness', label: t('disciplines.harness') },
                { value: 'banei', label: t('disciplines.banei') },
              ]}
            />
            <SeasonDisciplineGuide />
            <FilterSelectField
              id={`${idPrefix}-surface`}
              name="surface"
              label={t('filters.surface')}
              value={params.surface}
              allLabel={tFilter('all')}
              options={[
                { value: 'turf', label: t('surfaces.turf') },
                { value: 'dirt', label: t('surfaces.dirt') },
                { value: 'synthetic', label: t('surfaces.synthetic') },
                { value: 'jump', label: t('surfaces.jump') },
              ]}
            />
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="submit" variant="primary" className="min-h-[46px] text-base">
                {tFilter('apply')}
              </Button>
              {active ? (
                <FilterFocusLink
                  href={resetHref}
                  focusIntent={{ kind: 'search' }}
                  className={buttonClasses('quiet')}
                >
                  {t('clearFilters')}
                </FilterFocusLink>
              ) : null}
            </div>
          </div>
        </SeasonResponsiveDetails>
      </form>
    </SeasonFormEnhancer>
  );
}
