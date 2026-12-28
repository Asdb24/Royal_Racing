import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMonthHeading } from '@/lib/dates';
import { formatNumber } from '@/lib/numbers';
import { buildSeasonFilterChips, type SeasonQueryParams } from '@/lib/season-params';
import { formatRegion } from '@/ui/courses/region-names';

export function SeasonActiveSummary({
  params,
  activeSeason,
  total,
  rangeStart,
  rangeEnd,
}: {
  params: SeasonQueryParams;
  activeSeason: number;
  total: number;
  rangeStart: number;
  rangeEnd: number;
}) {
  const t = useTranslations('season');
  const tTerm = useTranslations('common.term.terms');
  const locale = useLocale() as Locale;
  const listedLabel = tTerm('listed.label');

  const chips = buildSeasonFilterChips(params, {
    country: (code) => t('filters.chipCountry', { value: t(`countries.${code}`) }),
    region: (value) => t('filters.chipRegion', { value: formatRegion(value, locale) }),
    month: (m) =>
      t('filters.chipMonth', {
        value: formatMonthHeading(`${activeSeason}-${String(m).padStart(2, '0')}`, locale),
      }),
    grade: (value) =>
      t('filters.chipGrade', {
        value:
          value === 'L'
            ? listedLabel
            : value === 'ungraded'
              ? t('grades.ungraded')
              : value,
      }),
    discipline: (value) =>
      t('filters.chipDiscipline', { value: t(`disciplines.${value}`) }),
    surface: (surface) => t('filters.chipSurface', { value: t(`surfaces.${surface}`) }),
    search: (value) => t('filters.chipSearch', { value }),
  });

  return (
    <div className="mb-3 space-y-2">
      <p role="status" className="text-base font-medium text-ink tabular-nums">
        {total === 0
          ? t('count', { count: 0 })
          : t('showingRange', { start: rangeStart, end: rangeEnd, total: formatNumber(total, locale) })}
      </p>

      {chips.length > 0 ? (
        <ul aria-label={t('filters.activeLabel')} className="flex list-none flex-wrap gap-2 p-0">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Link
                href={chip.removeHref}
                aria-label={t('filters.removeChip', { label: chip.label })}
                className="inline-flex min-h-[44px] max-w-full min-w-0 items-center gap-2 rounded-[6px] border border-ink bg-mist px-3 py-1 text-[0.92rem] font-medium text-ink no-underline hover:bg-surface"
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
