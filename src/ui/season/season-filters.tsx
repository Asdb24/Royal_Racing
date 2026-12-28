import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMonthHeading } from '@/lib/dates';
import type { SeasonRegionOption } from '@/lib/season-data';
import {
  buildSeasonFilterChips,
  buildSeasonHref,
  hasActiveSeasonFilters,
  type SeasonQueryParams,
} from '@/lib/season-params';
import { buttonClasses } from '@/ui/button';
import { FilterForm, type FilterField } from '@/ui/filter-form';
import { SeasonFormEnhancer } from './season-form-enhancer';

export interface SeasonFiltersProps {
  params: SeasonQueryParams;
  regions: readonly SeasonRegionOption[];
  total: number;
  rangeStart: number;
  rangeEnd: number;
}

function buildMonthOptions(locale: Locale) {
  return Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const padded = String(month).padStart(2, '0');
    return {
      value: String(month),
      label: formatMonthHeading(`2027-${padded}`, locale),
    };
  });
}

export function SeasonFilters({
  params,
  regions,
  total,
  rangeStart,
  rangeEnd,
}: SeasonFiltersProps) {
  const t = useTranslations('season');
  const tTerm = useTranslations('common.term.terms');
  const locale = useLocale() as Locale;
  const listedLabel = tTerm('listed.label');
  const active = hasActiveSeasonFilters(params);
  const fullSeason = params.view === 'all';

  const regionOptions = (
    params.country ? regions.filter((r) => r.country === params.country) : regions
  ).map((r) => ({
    value: r.region,
    label: params.country ? r.region : `${r.region} (${t(`countries.${r.country}`)})`,
  }));

  const fields: FilterField[] = [
    {
      kind: 'select',
      name: 'country',
      label: t('filters.country'),
      value: params.country,
      options: [
        { value: 'US', label: t('countries.US') },
        { value: 'JP', label: t('countries.JP') },
      ],
    },
    {
      kind: 'select',
      name: 'region',
      label: t('filters.region'),
      value: params.region,
      options: regionOptions,
    },
    {
      kind: 'select',
      name: 'month',
      label: t('filters.month'),
      value: params.month !== undefined ? String(params.month) : undefined,
      options: buildMonthOptions(locale),
    },
    {
      kind: 'select',
      name: 'grade',
      label: t('filters.grade'),
      value: params.grade,
      options: [
        { value: 'G1', label: 'G1' },
        { value: 'G2', label: 'G2' },
        { value: 'G3', label: 'G3' },
        { value: 'L', label: listedLabel },
      ],
    },
    {
      kind: 'select',
      name: 'surface',
      label: t('filters.surface'),
      value: params.surface,
      options: [
        { value: 'turf', label: t('surfaces.turf') },
        { value: 'dirt', label: t('surfaces.dirt') },
        { value: 'synthetic', label: t('surfaces.synthetic') },
        { value: 'jump', label: t('surfaces.jump') },
      ],
    },
    {
      kind: 'search',
      name: 'q',
      label: t('filters.search'),
      value: params.q,
      placeholder: t('filters.searchPlaceholder'),
    },
  ];

  const chips = buildSeasonFilterChips(params, {
    country: (code) => t(`filters.chipCountry`, { value: t(`countries.${code}`) }),
    region: (value) => t('filters.chipRegion', { value }),
    month: (m) =>
      t('filters.chipMonth', {
        value: formatMonthHeading(`2027-${String(m).padStart(2, '0')}`, locale),
      }),
    grade: (value) => t('filters.chipGrade', { value: value === 'L' ? listedLabel : value }),
    surface: (surface) => t('filters.chipSurface', { value: t(`surfaces.${surface}`) }),
    search: (value) => t('filters.chipSearch', { value }),
  });

  const resetHref = fullSeason ? '/season?view=all' : '/season';
  const toggleViewHref = fullSeason
    ? buildSeasonHref(params, { view: undefined, page: 1 })
    : buildSeasonHref(params, { view: 'all', month: undefined, page: 1 });

  return (
    <div className="mt-8">
      <SeasonFormEnhancer>
        <FilterForm
          action="/season"
          fields={fields}
          hiddenFields={fullSeason ? { view: 'all' } : undefined}
          hasActiveFilters={active}
          resetHref={resetHref}
          resetLabel={t('clearFilters')}
          heading={t('filters.heading')}
        />
      </SeasonFormEnhancer>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-base font-medium text-ink tabular-nums">
          {total === 0
            ? t('count', { count: 0 })
            : t('showingRange', { start: rangeStart, end: rangeEnd, total })}
        </p>

        <Link href={toggleViewHref} className={buttonClasses('quiet')}>
          {fullSeason ? t('viewUpcoming') : t('viewFullSeason')}
        </Link>
      </div>

      {chips.length > 0 ? (
        <ul aria-label={t('filters.activeLabel')} className="mt-4 flex list-none flex-wrap gap-2 p-0">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Link
                href={chip.removeHref}
                aria-label={t('filters.removeChip', { label: chip.label })}
                className="inline-flex min-h-[44px] max-w-full min-w-0 items-center gap-2 rounded-[6px] border border-ink bg-mist px-3.5 py-1 text-sm font-medium text-ink no-underline hover:bg-surface"
              >
                <span className="min-w-0 break-words">{chip.label}</span>
                <span aria-hidden="true" className="font-semibold">
                  ×
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
