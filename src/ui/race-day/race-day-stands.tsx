import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { formatNumber } from '@/lib/numbers';
import type { RaceDayDetail } from '@/modules/race-days';
import { Course } from '@/ui/course';
import { Term } from '@/ui/term';
import { resolveRaceDaySaleState } from './sale-state';

export interface RaceDayStandsProps {
  day: RaceDayDetail;
}

function formatStandView(
  trackView: string,
  t: ReturnType<typeof useTranslations<'raceDay'>>,
): string {
  const key = trackView.trim().toLowerCase();
  if (key === 'bend' || key === 'main' || key === 'finish' || key === 'rail') {
    return t(`viewDescriptions.${key}`);
  }
  return trackView;
}

export function RaceDayStands({ day }: RaceDayStandsProps) {
  const t = useTranslations('raceDay');
  const tCourse = useTranslations('common.course');
  const locale = useLocale() as Locale;
  const saleState = resolveRaceDaySaleState(day);

  return (
    <section aria-labelledby="stands-heading" className="mt-12">
      <h2 id="stands-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
        {t('standsHeading')}
      </h2>

      <div className="mt-4 border-l-4 border-ink bg-mist px-5 py-4">
        <p className="rr-prose font-medium text-ink">
          {saleState.canSell
            ? t('salesNote')
            : t(`notOnSaleReasons.${saleState.reason}`)}
        </p>
      </div>

      {day.stands.length > 0 ? (
        <>
          <div className="mt-8 hidden max-w-[780px] min-[900px]:block">
            <Course
              surfaces={day.venue.surface}
              direction={day.venue.direction}
              size="full"
              stands={day.stands.map((stand) => ({
                code: stand.code,
                href: `#stand-${stand.code}`,
                label: tCourse(`stands.${stand.code}`),
                detail:
                  stand.kind === 'reserved' ? t('standReserved') : t('standGeneral'),
                priceText: formatMoney(stand.priceMinor, stand.currency, locale),
              }))}
            />
          </div>

          <ul className="mt-8 grid list-none grid-cols-1 gap-4 p-0 min-[640px]:grid-cols-2">
            {day.stands.map((stand) => (
              <li
                key={stand.code}
                id={`stand-${stand.code}`}
                className="flex h-full scroll-mt-6 flex-col border-t-[4px] border-ink bg-surface p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[1.25rem] font-semibold text-ink">
                    {tCourse(`stands.${stand.code}`)}
                  </h3>
                  <span className="text-[1.25rem] font-semibold text-ink tabular-nums">
                    {formatMoney(stand.priceMinor, stand.currency, locale)}
                  </span>
                </div>

                <dl className="mt-3 space-y-1.5 text-sm text-muted">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <dt className="font-medium text-ink">{t('standTypeLabel')}:</dt>
                    <dd>
                      {stand.kind === 'reserved' ? (
                        <Term term="seating">{t('standReserved')}</Term>
                      ) : (
                        <span className="inline-flex min-h-[44px] items-center">{t('standGeneral')}</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <dt className="font-medium text-ink">{t('standCapacityLabel')}:</dt>
                    <dd className="tabular-nums">
                      {stand.kind === 'reserved'
                        ? t('standCapacityReserved', { count: formatNumber(stand.capacity, locale) })
                        : t('standCapacityGeneral', { count: formatNumber(stand.capacity, locale) })}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <dt className="font-medium text-ink">{t('standRoofLabel')}:</dt>
                    <dd>{stand.covered ? t('coveredYes') : t('coveredNo')}</dd>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <dt className="font-medium text-ink">{t('standViewLabel')}:</dt>
                    <dd>{formatStandView(stand.trackView, t)}</dd>
                  </div>
                </dl>

                <p className="mt-auto border-t border-rule pt-3 text-sm text-muted">
                  {saleState.canSell ? t('standPriceDemoNote') : t('notOnSaleShort')}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
