import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatStart, formatTimeZoneAbbr } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import type { RaceDayDetail } from '@/modules/race-days';
import { GradeTag } from '@/ui/grade-tag';
import { ProperName } from '@/ui/proper-name';
import { SourceLink } from '@/ui/source-link';
import { TentativeTag } from '@/ui/tentative-tag';
import { Term, type TermKey } from '@/ui/term';

export interface RaceDayScheduleProps {
  day: RaceDayDetail;
}

function gradeTermKey(grade: 'G1' | 'G2' | 'G3' | 'L'): TermKey {
  if (grade === 'G1') return 'g1';
  if (grade === 'G2') return 'g2';
  if (grade === 'G3') return 'g3';
  return 'listed';
}

function surfaceTermKey(surface: 'dirt' | 'turf' | 'synthetic' | 'jump'): TermKey | null {
  if (surface === 'turf') return 'turf';
  if (surface === 'dirt') return 'dirt';
  if (surface === 'jump') return 'jump';
  return null;
}

export function RaceDaySchedule({ day }: RaceDayScheduleProps) {
  const t = useTranslations('raceDay');
  const tTerm = useTranslations('common.term.terms');
  const locale = useLocale() as Locale;
  const listedLabel = tTerm('listed.label');

  return (
    <section aria-labelledby="schedule-heading" className="mt-14 border-t border-rule pt-10">
      <h2 id="schedule-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
        {t('scheduleHeading')}
      </h2>
      <p className="rr-prose mt-2 text-muted">{t('scheduleIntro')}</p>

      {day.races.length === 0 ? null : (
      <ol className="mt-6 list-none divide-y divide-rule border-y border-rule p-0">
        {day.races.map((race) => {
          const start = race.startsAt
            ? formatStart(race.startsAt, day.venue.timezone, locale)
            : null;
          const tzAbbr = race.startsAt
            ? formatTimeZoneAbbr(race.startsAt, day.venue.timezone, locale)
            : null;
          const surfTerm = surfaceTermKey(race.surface);
          const showFurlongTerm =
            locale === 'en' && day.venue.country === 'US' && race.distanceM < 1609;

          return (
            <li key={race.id} className="py-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <GradeTag
                      grade={race.grade}
                      obstacle={race.obstacle}
                      pendingGrade={race.pendingGrade}
                    />
                    {race.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
                  </div>

                  <h3 className="mt-2 text-[1.35rem] font-semibold text-ink">
                    <ProperName
                      nameEn={race.nameEn}
                      nameJa={race.nameJa}
                      layout="stacked"
                    />
                  </h3>

                  <dl className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <dt className="text-muted">{t('gradeLabel')}:</dt>
                      <dd className="flex flex-wrap items-center gap-1">
                        <Term term={gradeTermKey(race.grade)}>
                          {race.grade === 'L' ? listedLabel : race.grade}
                        </Term>
                        {race.obstacle ? <Term term="jump" /> : null}
                      </dd>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <dt className="text-muted">{t('surfaceLabel')}:</dt>
                      <dd>
                        {surfTerm ? (
                          <Term term={surfTerm}>{t(`surfaces.${race.surface}`)}</Term>
                        ) : (
                          t(`surfaces.${race.surface}`)
                        )}
                      </dd>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      <dt className="text-muted">{t('distanceLabel')}:</dt>
                      <dd className="flex flex-wrap items-center gap-1">
                        <span>
                          {formatDistance(race.distanceM, locale, {
                            country: day.venue.country,
                          })}
                        </span>
                        {showFurlongTerm ? <Term term="furlong" /> : null}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="shrink-0 text-left min-[640px]:text-right">
                  {start ? (
                    <div className="tabular-nums">
                      <p className="text-lg font-semibold text-ink">
                        {start.local} {tzAbbr}
                      </p>
                      <p className="text-xs text-muted">{t('localTime')}</p>
                      {start.viewer ? (
                        <p className="mt-1 text-sm text-muted">
                          {t('viewerTime')}: {start.viewer}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-sm text-muted">{t('postTimeTba')}</p>
                  )}
                  <div className="mt-2">
                    <SourceLink href={race.sourceUrl} />
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      )}
    </section>
  );
}
