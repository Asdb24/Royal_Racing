import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { formatNumber } from '@/lib/numbers';
import type { RaceDayDetail } from '@/modules/race-days';
import { Course } from '@/ui/course';
import { Term } from '@/ui/term';
import { resolveRaceDaySaleState } from './sale-state';
import { StandPicker } from './stand-picker';

export interface RaceDayStandsProps {
  day: RaceDayDetail;
  now?: Date;
}

function formatStandView(
  trackView: string,
  isStraight: boolean,
  isHarnessDay: boolean,
  t: ReturnType<typeof useTranslations<'raceDay'>>,
): string {
  const key = trackView.trim().toLowerCase();
  if (key === 'bend' || key === 'main' || key === 'finish' || key === 'rail') {
    if (isStraight) return t(`straightViewDescriptions.${key}`);
    if (isHarnessDay) return t(`harnessViewDescriptions.${key}`);
    return t(`viewDescriptions.${key}`);
  }
  return trackView;
}

export function RaceDayStands({ day, now }: RaceDayStandsProps) {
  const t = useTranslations('raceDay');
  const tCourse = useTranslations('common.course');
  const locale = useLocale() as Locale;
  const saleState = resolveRaceDaySaleState({ ...day, onDate: day.onDate, now });
  const isStraight = day.venue.direction === 'straight';
  const isHarnessDay =
    day.races.length > 0 && day.races.every((r) => r.discipline === 'harness');

  const standItems = day.stands.map((stand) => ({
    code: stand.code,
    label: isStraight ? t(`straightStands.${stand.code}`) : tCourse(`stands.${stand.code}`),
    priceText: saleState.showReferencePrices
      ? formatMoney(stand.priceMinor, stand.currency, locale)
      : '',
    typeText: stand.kind === 'reserved' ? t('standReserved') : t('standGeneral'),
    capacityText:
      stand.kind === 'reserved'
        ? t('standCapacityReserved', { count: formatNumber(stand.capacity, locale) })
        : t('standCapacityGeneral', { count: formatNumber(stand.capacity, locale) }),
    roofText: stand.covered ? t('coveredYes') : t('coveredNo'),
    viewText: formatStandView(stand.trackView, isStraight, isHarnessDay, t),
  }));

  return (
    <section aria-labelledby="stands-heading" className="mt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="stands-heading" className="text-[clamp(1.4rem,2.4vw,1.9rem)] font-semibold text-ink">
          {t('standsHeading')}
        </h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.95rem] text-muted">
          <Term term="seating">{t('standReserved')}</Term>
          <span>{t('standPickerHint')}</span>
        </p>
      </div>

      <div className="mt-2.5 border-l-4 border-ink bg-mist px-4 py-2.5">
        <p className="rr-prose text-[0.95rem] font-medium text-ink">
          {t(`notOnSaleReasons.${saleState.reason}`)}
        </p>
      </div>

      {standItems.length > 0 ? (
        <StandPicker
          stands={standItems}
          surfaces={day.venue.surface}
          direction={day.venue.direction}
          venueSlug={day.venue.slug}
          selectedLabel={t('standSelected')}
          listAriaLabel={t('standsListAria')}
        />
      ) : (
        <div className="mt-6 max-w-[780px]">
          <Course
            surfaces={day.venue.surface}
            direction={day.venue.direction}
            size="full"
            transitionSlug={day.venue.slug}
          />
        </div>
      )}
    </section>
  );
}
