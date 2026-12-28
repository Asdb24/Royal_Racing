import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { RaceDayDetail } from '@/modules/race-days';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { useStandCopy } from '@/ui/stands';
import { Term } from '@/ui/term';
import { resolveRaceDaySaleState } from './sale-state';
import { StandPicker } from './stand-picker';

export interface RaceDayStandsProps {
  day: RaceDayDetail;
  now?: Date;
}

export function RaceDayStands({ day, now }: RaceDayStandsProps) {
  const t = useTranslations('raceDay');
  const locale = useLocale() as Locale;
  const saleState = resolveRaceDaySaleState({ ...day, onDate: day.onDate, now });
  const isHarnessDay =
    day.races.length > 0 && day.races.every((r) => r.discipline === 'harness');

  const describe = useStandCopy(day.venue.direction, isHarnessDay);

  const standItems = day.stands.map((stand) => {
    const copy = describe(stand);
    return {
      code: stand.code,
      label: copy.name,
      priceText: saleState.showReferencePrices
        ? formatMoney(stand.priceMinor, stand.currency, locale)
        : '',
      typeText: copy.kind,
      capacityText: copy.capacity,
      roofText: copy.roof,
      viewText: copy.view,
    };
  });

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
            surfaceOrder={sourcedSurfaceOrder(day.venue.slug)}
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
