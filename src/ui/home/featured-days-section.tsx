import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatNumber } from '@/lib/numbers';
import { buttonClasses } from '@/ui/button';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { EmptyState } from '@/ui/empty-state';
import { GradeTag } from '@/ui/grade-tag';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';
import type { StageDayView } from './home-types';

export interface FeaturedDaysSectionProps {
  days: readonly StageDayView[];
  locale: Locale;
  activeCountry: 'US' | 'JP' | undefined;
  seasonYear: number | null;
  seasonRaceCount: number;
}

function ActiveCheck({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="mr-1.5 shrink-0">
      <path d="M3 8.5L6.5 12L13 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export async function FeaturedDaysSection({
  days,
  locale,
  activeCountry,
  seasonYear,
  seasonRaceCount,
}: FeaturedDaysSectionProps) {
  const t = await getTranslations('home');

  const filterLinks = [
    { key: 'all', value: undefined, href: '/', label: t('filterAll') },
    { key: 'us', value: 'US' as const, href: '/?country=US', label: t('filterUs') },
    { key: 'jp', value: 'JP' as const, href: '/?country=JP', label: t('filterJp') },
  ];

  return (
    <section
      aria-labelledby="featured-race-days-heading"
      className="pt-20 min-[900px]:pt-28"
    >
      <Reveal variant="draw" className="mb-8 border-t border-rule">
        <span className="block" />
      </Reveal>
      <div className="mb-7 flex flex-wrap items-end justify-between gap-5">
        <h2
          id="featured-race-days-heading"
          className="text-[clamp(2rem,3.6vw,3rem)] font-semibold text-ink"
        >
          {t('featuredHeading')}
        </h2>

        <nav aria-label={t('countryFilterLabel')} className="flex flex-wrap gap-1.5">
          {filterLinks.map((item) => {
            const active = activeCountry === item.value;
            return (
              <Link
                key={item.key}
                href={item.href}
                scroll={false}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center rounded-[6px] border px-4 text-base no-underline ${
                  active
                    ? 'border-ink bg-ink font-semibold text-paper'
                    : 'border-field bg-surface font-medium text-ink hover:bg-mist'
                }`}
              >
                <ActiveCheck visible={active} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {days.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title={t('emptyFeaturedTitle')}
          body={t('emptyFeaturedBody')}
          action={{ href: '/', label: t('clearCountryFilter') }}
        />
      ) : (
        <Reveal as="ul" variant="rise" stagger className="list-none border-b border-rule p-0">
          {days.map((day, index) => (
            <li key={day.raceSlug} className="border-t border-rule">
              <Link
                href={`/race-days/${day.raceDaySlug}`}
                transitionTypes={['nav-forward']}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-6 text-ink no-underline hover:bg-mist/40 min-[900px]:grid-cols-[minmax(0,220px)_112px_minmax(0,1fr)_auto] min-[900px]:gap-6 min-[1100px]:grid-cols-[minmax(0,264px)_132px_minmax(0,1fr)_auto] min-[1100px]:gap-8"
              >
                <div className="min-w-0 leading-[1.35] text-muted">
                  <strong className="block text-[1.1rem] font-semibold text-ink tabular-nums min-[900px]:text-[1.2rem]">
                    {day.dateText}
                  </strong>
                  <span className="mt-1 block text-[max(16px,0.94rem)] tabular-nums">
                    {t('localTime', { time: day.timeLocal })}
                  </span>
                  {day.timeViewer ? (
                    <span className="block text-[max(16px,0.94rem)] tabular-nums">
                      {t('viewerTime', { time: day.timeViewer })}
                    </span>
                  ) : null}
                  {day.isTentative ? (
                    <span className="mt-1.5 mr-1.5 inline-block">
                      <TentativeTag kind="date" />
                    </span>
                  ) : null}
                  {day.timeEstimated ? (
                    <span className="mt-1.5 inline-block">
                      <TentativeTag kind="time" />
                    </span>
                  ) : null}
                </div>

                <div className="col-start-2 row-start-1 min-[900px]:col-start-auto min-[900px]:row-start-auto">
                  <Course
                    surfaceOrder={sourcedSurfaceOrder(day.venueSlug)}
                    surfaces={[day.surface]}
                    direction={day.direction}
                    size="mini"
                    decorative
                    transitionSlug={days.findIndex((d) => d.venueSlug === day.venueSlug) === index ? day.venueSlug : undefined}
                    className="w-[84px] min-[900px]:w-[112px] min-[1100px]:w-[120px]"
                  />
                </div>

                <div className="col-span-2 min-w-0 min-[900px]:col-span-1">
                  <h3 className="text-[1.4rem] font-semibold text-ink min-[900px]:text-[1.6rem]">
                    <span className="mr-2 inline-block align-middle">
                      <GradeTag grade={day.grade} localGrade={day.localGrade} />
                    </span>
                    <ProperName
                      nameEn={day.raceNameEn}
                      nameJa={day.raceNameJa}
                    />
                    {!day.isTentative && day.isRaceTentative ? (
                      <span className="ml-2 inline-block align-middle">
                        <TentativeTag kind="date" />
                      </span>
                    ) : null}
                  </h3>
                  <p className="mt-1.5 text-muted">
                    <span lang={day.venuePrimaryLang}>{day.displayVenueName}</span>
                    <span> · </span>
                    <span>{day.surface === 'turf' ? t('surfaceTurf') : t('surfaceDirt')}</span>
                    <span> · </span>
                    <span className="tabular-nums">{day.distanceText}</span>
                  </p>
                </div>

                {day.fromPriceText ? (
                  <div className="col-span-2 text-left tabular-nums min-[900px]:col-span-1 min-[900px]:text-right">
                    <strong className="text-[1.15rem] font-semibold text-ink">
                      {day.fromPriceText}
                    </strong>
                  </div>
                ) : null}
              </Link>
            </li>
          ))}
        </Reveal>
      )}

      <p className="mt-7">
        <Link
          href="/season"
          transitionTypes={['nav-forward']}
          className={buttonClasses('quiet')}
        >
          {seasonYear !== null && seasonRaceCount > 0
            ? t('seeAllRacesSeason', { count: formatNumber(seasonRaceCount, locale), year: seasonYear })
            : t('seeAllRaces')}
        </Link>
      </p>
    </section>
  );
}
