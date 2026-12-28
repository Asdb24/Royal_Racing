import type { CSSProperties } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatStart } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { RaceDayDetail } from '@/modules/race-days';
import { DisciplineTag } from '@/ui/discipline-tag';
import { ProperName } from '@/ui/proper-name';
import { LocalGradeBadge } from '@/ui/season/local-grade-badge';
import { SourceLink } from '@/ui/source-link';
import { TentativeTag } from '@/ui/tentative-tag';
import { Term, type TermKey } from '@/ui/term';
import { orderRaceDayProgram } from './order-races';
import { RaceDayTimelineRail } from './race-day-timeline-rail';

export interface RaceDayScheduleProps {
  day: RaceDayDetail;
}

function surfaceTermsFor(races: RaceDayDetail['races']): TermKey[] {
  const keys = new Set<TermKey>();
  for (const r of races) {
    if (r.surface === 'turf') keys.add('turf');
    if (r.surface === 'dirt') keys.add('dirt');
    if (r.surface === 'jump' || r.obstacle) keys.add('jump');
  }
  return [...keys];
}

function HeadlineRaceBlock({
  race,
  day,
}: {
  race: RaceDayDetail['races'][number];
  day: RaceDayDetail;
}) {
  const t = useTranslations('raceDay');
  const locale = useLocale() as Locale;
  const start = race.startsAt ? formatStart(race.startsAt, day.venue.timezone, locale) : null;
  const tzAbbr = race.startsAt
    ? formatReadableTimeZoneAbbr(race.startsAt, day.venue.timezone, locale)
    : null;
  const showFurlongTerm = locale === 'en' && day.venue.country === 'US' && race.distanceM < 1609;
  const secondaryRaceJa = japaneseNameFor(race.nameJa, day.venue.country, locale);

  return (
    <article className="rr-timeline-dot-row rr-timeline-dot-main border-y-2 border-ink bg-surface py-6 px-5 min-[768px]:px-7">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="text-[0.95rem] font-semibold text-ink">{t('mainRaceLabel')}</span>
        <LocalGradeBadge
          grade={race.grade}
          localGrade={race.localGrade}
          obstacle={race.obstacle}
          pendingGrade={race.pendingGrade}
          namespace="raceDay"
        />
        <DisciplineTag discipline={race.discipline} />
        {race.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
      </div>

      <div className="mt-3 flex flex-col gap-5 min-[768px]:flex-row min-[768px]:items-end min-[768px]:justify-between">
        <div className="min-w-0">
          <h3 className="text-[clamp(1.65rem,3vw,2.4rem)] font-semibold leading-tight text-ink [&_[lang='ja']]:text-[0.95rem]">
            <ProperName nameEn={race.nameEn} nameJa={secondaryRaceJa} layout="stacked" />
          </h3>
          <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[1.1rem] font-medium text-ink tabular-nums">
            <span>{t(`surfaces.${race.surface}`)}</span>
            <span className="inline-flex items-center gap-1.5">
              {formatDistance(race.distanceM, locale, { country: day.venue.country })}
              {showFurlongTerm ? <Term term="furlong" /> : null}
            </span>
          </p>
        </div>

        <div className="shrink-0 text-left min-[768px]:text-right">
          {start ? (
            <div className="tabular-nums">
              <p className="text-[1.6rem] font-semibold leading-tight text-ink">
                {start.local} {tzAbbr}
              </p>
              <p className="mt-0.5 text-[0.92rem] text-muted">{t('localTime')}</p>
              {start.viewer ? (
                <p className="mt-1 text-[0.95rem] text-ink">
                  {t('viewerTime')}: {formatViewerTimeWithZone(race.startsAt!, locale, start.viewer)}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-base text-muted">{t('postTimeTba')}</p>
          )}
          <div className="mt-2">
            <SourceLink href={race.sourceUrl} />
          </div>
        </div>
      </div>
    </article>
  );
}

export function RaceDaySchedule({ day }: RaceDayScheduleProps) {
  const t = useTranslations('raceDay');
  const locale = useLocale() as Locale;
  const { headline, supporting } = orderRaceDayProgram(day.races);
  const surfTerms = surfaceTermsFor(supporting);
  const showFurlongInHeader =
    locale === 'en' && day.venue.country === 'US' && supporting.some((r) => r.distanceM < 1609);
  const showGradeColumn = supporting.some(
    (r) => r.grade !== null || Boolean(r.localGrade?.trim()) || r.pendingGrade !== null,
  );

  return (
    <section aria-labelledby="schedule-heading" className="mt-14 border-t border-rule pt-10">
      <h2 id="schedule-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
        {t('scheduleHeading')}
      </h2>
      <p className="rr-prose mt-2 text-base text-muted">{t('scheduleIntro')}</p>

      <div className="rr-schedule-timeline mt-6">
        <RaceDayTimelineRail />
        {headline ? <HeadlineRaceBlock race={headline} day={day} /> : null}

        {supporting.length > 0 ? (
          <div className="mt-6">
            <h3 className="sr-only">{t('supportingRacesHeading')}</h3>
            <table className="w-full border-collapse text-left">
              <thead className="block border-b border-rule pb-3 min-[768px]:table-header-group min-[768px]:pb-0">
                <tr className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.92rem] font-semibold text-ink min-[768px]:table-row">
                  <th scope="col" className="sr-only min-[768px]:not-sr-only min-[768px]:table-cell min-[768px]:py-3 min-[768px]:pr-4">
                    {t('colRace')}
                  </th>
                  {showGradeColumn ? (
                    <th scope="col" className="inline-flex items-center gap-1 min-[768px]:table-cell min-[768px]:py-3 min-[768px]:pr-4">
                      <Term term="g1">{t('gradeLabel')}</Term>
                    </th>
                  ) : null}
                  <th scope="col" className="inline-flex flex-wrap items-center gap-x-1 min-[768px]:table-cell min-[768px]:py-3 min-[768px]:pr-4">
                    <span className="mr-1">{t('surfaceLabel')}</span>
                    {surfTerms.length > 0 ? (
                      <span className="inline-flex flex-wrap items-center font-normal">
                        <span>(</span>
                        {surfTerms.map((termKey, idx) => (
                          <span key={termKey} className="inline-flex items-center">
                            {idx > 0 ? <span className="mr-1">,</span> : null}
                            <Term term={termKey} />
                          </span>
                        ))}
                        <span>)</span>
                      </span>
                    ) : null}
                  </th>
                  <th scope="col" className="inline-flex items-center gap-1 min-[768px]:table-cell min-[768px]:py-3 min-[768px]:pr-4">
                    {showFurlongInHeader ? (
                      <Term term="furlong">{t('distanceLabel')}</Term>
                    ) : (
                      t('distanceLabel')
                    )}
                  </th>
                  <th scope="col" className="sr-only min-[768px]:not-sr-only min-[768px]:table-cell min-[768px]:py-3 min-[768px]:text-right">
                    {t('colPostTime')}
                  </th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-rule border-b border-rule min-[768px]:table-row-group">
                {supporting.map((race, idx) => {
                  const start = race.startsAt
                    ? formatStart(race.startsAt, day.venue.timezone, locale)
                    : null;
                  const tzAbbr = race.startsAt
                    ? formatReadableTimeZoneAbbr(race.startsAt, day.venue.timezone, locale)
                    : null;
                  const secondaryRaceJa = japaneseNameFor(race.nameJa, day.venue.country, locale);
                  const rowStyle = { '--rr-row-slot': idx % 6 } as CSSProperties;
                  return (
                    <tr
                      key={race.id}
                      data-rr-reveal="rise"
                      style={rowStyle}
                      className="rr-program-row flex flex-col gap-2 py-4 min-[768px]:table-row min-[768px]:py-0"
                    >
                      <td className="rr-timeline-dot-row min-[768px]:py-4 min-[768px]:pr-4 min-[768px]:align-top">
                        <span className="block text-[1.08rem] font-semibold text-ink [&_[lang='ja']]:text-[0.92rem]">
                          <ProperName nameEn={race.nameEn} nameJa={secondaryRaceJa} layout="stacked" />
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-[0.92rem]">
                          <DisciplineTag discipline={race.discipline} />
                          {race.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
                          <SourceLink href={race.sourceUrl} />
                        </span>
                      </td>
                      {showGradeColumn ? (
                        <td className="empty:hidden min-[768px]:py-4 min-[768px]:pr-4 min-[768px]:align-top min-[768px]:empty:table-cell">
                          <LocalGradeBadge
                            grade={race.grade}
                            localGrade={race.localGrade}
                            obstacle={race.obstacle}
                            pendingGrade={race.pendingGrade}
                            namespace="raceDay"
                          />
                        </td>
                      ) : null}
                      <td className="text-[0.95rem] text-ink min-[768px]:py-4 min-[768px]:pr-4 min-[768px]:align-top">
                        {t(`surfaces.${race.surface}`)}
                      </td>
                      <td className="text-[0.95rem] text-ink tabular-nums min-[768px]:py-4 min-[768px]:pr-4 min-[768px]:align-top">
                        {formatDistance(race.distanceM, locale, { country: day.venue.country })}
                      </td>
                      <td className="text-[0.95rem] text-ink tabular-nums min-[768px]:py-4 min-[768px]:text-right min-[768px]:align-top">
                        {start ? (
                          <div>
                            <span className="font-semibold">
                              {start.local} {tzAbbr}
                            </span>
                            {start.viewer ? (
                              <span className="block text-[0.9rem] text-muted">
                                {t('viewerTime')}: {formatViewerTimeWithZone(race.startsAt!, locale, start.viewer)}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-muted">{t('postTimeTba')}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </section>
  );
}
