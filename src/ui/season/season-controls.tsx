import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { AvailableSeason } from '@/lib/season-data';
import { buildSeasonHref, type SeasonQueryParams } from '@/lib/season-params';

export interface SeasonControlsProps {
  seasons: readonly AvailableSeason[];
  activeSeason: number;
  activeSeasonInfo: AvailableSeason | null;
  params: SeasonQueryParams;
}

export function SeasonControls({
  seasons,
  activeSeason,
  activeSeasonInfo,
  params,
}: SeasonControlsProps) {
  const t = useTranslations('season');
  const isAllDates = params.view === 'all';
  const upcomingHref = buildSeasonHref(params, { season: activeSeason, view: undefined, page: 1 });
  const allDatesHref = buildSeasonHref(params, { season: activeSeason, view: 'all', page: 1 });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {seasons.length > 0 ? (
          <nav aria-label={t('seasonPickerLabel')} className="flex flex-wrap items-center gap-1.5">
            {seasons.map((item, idx) => {
              const isCurrent = item.season === activeSeason;
              const href = buildSeasonHref(params, {
                season: item.season,
                month: undefined,
                page: 1,
              });
              return (
                <span key={item.season} className="inline-flex items-center gap-1.5">
                  {idx > 0 ? (
                    <span aria-hidden="true" className="text-muted">
                      |
                    </span>
                  ) : null}
                  <Link
                    href={href}
                    aria-current={isCurrent ? 'true' : undefined}
                    className={`inline-flex min-h-[44px] items-center rounded-[4px] px-3 text-base tabular-nums no-underline ${
                      isCurrent
                        ? 'border-b-[3px] border-ink bg-mist font-semibold text-ink'
                        : 'border-b-[3px] border-transparent text-ink underline underline-offset-4 hover:bg-mist'
                    }`}
                  >
                    <span>{item.season}</span>
                    {item.allTentative ? (
                      <span className="ml-1.5 text-[0.9rem] font-normal text-muted">
                        ({t('provisionalSeasonShort')})
                      </span>
                    ) : null}
                  </Link>
                </span>
              );
            })}
          </nav>
        ) : null}

        <nav aria-label={t('viewModeLabel')} className="inline-flex items-center gap-1.5">
          <Link
            href={upcomingHref}
            aria-current={!isAllDates ? 'true' : undefined}
            className={`inline-flex min-h-[44px] items-center rounded-[6px] border px-3.5 text-base font-medium no-underline ${
              !isAllDates
                ? 'border-ink bg-ink text-paper'
                : 'border-field bg-surface text-ink hover:bg-mist'
            }`}
          >
            {t('viewUpcoming')}
          </Link>
          <Link
            href={allDatesHref}
            aria-current={isAllDates ? 'true' : undefined}
            className={`inline-flex min-h-[44px] items-center rounded-[6px] border px-3.5 text-base font-medium no-underline ${
              isAllDates
                ? 'border-ink bg-ink text-paper'
                : 'border-field bg-surface text-ink hover:bg-mist'
            }`}
          >
            {t('viewAllDates')}
          </Link>
        </nav>
      </div>

      {activeSeasonInfo?.allTentative ? (
        <p className="rr-prose border-l-4 border-field bg-mist px-4 py-2.5 text-[0.95rem] text-ink">
          {t('provisionalSeasonNotice', { season: activeSeason })}
        </p>
      ) : null}
    </div>
  );
}
