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

  const standItems = day.stands.map((stand) => ({
    code: stand.code,
    label: tCourse(`stands.${stand.code}`),
    priceText: formatMoney(stand.priceMinor, stand.currency, locale),
    typeText: stand.kind === 'reserved' ? t('standReserved') : t('standGeneral'),
    capacityText:
      stand.kind === 'reserved'
        ? t('standCapacityReserved', { count: formatNumber(stand.capacity, locale) })
        : t('standCapacityGeneral', { count: formatNumber(stand.capacity, locale) }),
    roofText: stand.covered ? t('coveredYes') : t('coveredNo'),
    viewText: formatStandView(stand.trackView, t),
  }));

  return (
    <section aria-labelledby="stands-heading" className="mt-12">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="stands-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
          {t('standsHeading')}
        </h2>
        <p className="text-[0.95rem] text-muted">
          <Term term="seating">{t('standReserved')}</Term>
          {' · '}
          {t('standPickerHint')}
        </p>
      </div>

      <div className="mt-4 border-l-4 border-ink bg-mist px-5 py-4">
        <p className="rr-prose text-base font-medium text-ink">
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
        <div className="mt-8 max-w-[780px]">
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
