import { useLocale, useTranslations } from 'next-intl';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { RaceDayDetail } from '@/modules/race-days';
import { Course, type StandCode } from '@/ui/course';
import { getSeatLabels } from '@/ui/seats/labels';
import { NoJsSeatForm } from '@/ui/seats/no-js-seat-form';
import type { HoldActionResponse } from '@/ui/seats/race-day-booking';
import type { StandSummary } from '@/ui/seats/types';
import type { AvailabilityPayload, AvailabilitySeatDto, AvailabilityStandDto } from '@/ui/seats/use-availability-poll';
import { Term } from '@/ui/term';
import { resolveRaceDaySaleState, type RaceDaySaleContext } from './sale-state';
import { resolveRaceDayDiscipline, resolveStandLabel, resolveStandViewText } from './stand-copy';
import { StandCourseStage } from './stand-course-stage';

export interface RaceDayStandsProps {
  day: RaceDayDetail;
  saleContext?: RaceDaySaleContext;
  initialStandCode?: StandCode;
  initialStands?: readonly AvailabilityStandDto[];
  initialSeats?: readonly AvailabilitySeatDto[];
  initialServerTime?: string;
  initialSalesStatus?: AvailabilityPayload['salesStatus'];
  initialSeatIds?: readonly number[];
  initialErrorCode?: string | null;
  initialTakenIds?: readonly number[];
  maxTickets?: number;
  viewerState?: 'guest' | 'unverified' | 'verified';
  onHoldSeats?: (input: { raceDayId: number; seatIds: number[]; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldGeneral?: (input: { raceDayId: number; standId: number; count: number; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldBestSeats?: (input: { raceDayId: number; count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldSeatsForm?: (formData: FormData) => Promise<void>;
  onHoldGeneralForm?: (formData: FormData) => Promise<void>;
}

const noopHold = async (): Promise<HoldActionResponse> => ({ ok: false, error: { code: 'SALES_CLOSED' } });
const noopForm = async () => undefined;

export function RaceDayStands({
  day,
  saleContext,
  initialStandCode,
  initialStands = [],
  initialSeats = [],
  initialServerTime = '',
  initialSalesStatus = 'closed',
  initialSeatIds,
  initialErrorCode,
  initialTakenIds,
  maxTickets = 6,
  viewerState = 'guest',
  onHoldSeats = noopHold,
  onHoldGeneral = noopHold,
  onHoldBestSeats = noopHold,
  onHoldSeatsForm = noopForm,
  onHoldGeneralForm = noopForm,
}: RaceDayStandsProps) {
  const t = useTranslations('raceDay');
  const tCourse = useTranslations('common.course');
  const locale = useLocale() as Locale;
  const seatLabels = getSeatLabels(locale);
  const saleState = resolveRaceDaySaleState(day, saleContext);
  const discipline = resolveRaceDayDiscipline(day);

  const availByCode = new Map(initialStands.map((s) => [s.standCode, s]));
  const standIdByCode: Partial<Record<StandCode, number>> = {};
  const trackViews: Partial<Record<StandCode, string>> = {};
  const standPriceTexts: Partial<Record<StandCode, string>> = {};

  const standsMeta: StandSummary[] = day.stands.map((stand) => {
    const label = resolveStandLabel(stand.code, discipline, tCourse(`stands.${stand.code}`), (k) => t(k as 'standReserved'));
    const viewText = resolveStandViewText(stand.trackView, discipline, (k) => t(k as 'standReserved'));
    const capacityText =
      stand.kind === 'general'
        ? t('standCapacityGeneral', { count: stand.capacity })
        : t('standCapacityReserved', { count: stand.capacity });
    const live = availByCode.get(stand.code);
    standIdByCode[stand.code] = stand.standId;
    trackViews[stand.code] = stand.trackView;
    standPriceTexts[stand.code] = formatMoney(stand.priceMinor, stand.currency, locale);
    return {
      code: stand.code,
      kind: stand.kind,
      name: label,
      description: capacityText,
      priceMinor: live?.priceMinor ?? stand.priceMinor,
      currency: live?.currency ?? stand.currency,
      covered: stand.covered,
      viewLabel: viewText,
      freeCount: live?.free ?? stand.capacity,
      wheelchairFreeCount: live?.wheelchairFree ?? 0,
    };
  });

  const resolvedInitialStand =
    initialStandCode && standsMeta.some((s) => s.code === initialStandCode)
      ? initialStandCode
      : standsMeta[0]?.code ?? 'main';
  const activeStandMeta = standsMeta.find((s) => s.code === resolvedInitialStand) ?? standsMeta[0];
  const basePath = localizedPath(locale, `/race-days/${day.slug}`);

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

      {standsMeta.length > 0 ? (
        <>
          <StandCourseStage
            raceDayId={day.id}
            slug={day.slug}
            locale={locale}
            venueSlug={day.venue.slug}
            surfaces={day.venue.surface}
            direction={day.venue.direction}
            discipline={discipline}
            standsMeta={standsMeta}
            standIdByCode={standIdByCode}
            trackViews={trackViews}
            standPriceTexts={standPriceTexts}
            maxTickets={maxTickets}
            initialStandCode={resolvedInitialStand}
            initialStands={initialStands}
            initialSeats={initialSeats}
            initialServerTime={initialServerTime}
            initialSalesStatus={initialSalesStatus}
            initialSeatIds={initialSeatIds}
            initialErrorCode={initialErrorCode}
            initialTakenIds={initialTakenIds}
            viewerState={viewerState}
            canBook={saleState.canBuyNow}
            signInBasePath={basePath}
            verifyHref={localizedPath(locale, '/verify')}
            onHoldSeats={onHoldSeats}
            onHoldGeneral={onHoldGeneral}
            onHoldBestSeats={onHoldBestSeats}
          />
          {saleState.canBuyNow && activeStandMeta ? (
            <NoJsSeatForm
              raceDayId={day.id}
              slug={day.slug}
              locale={locale}
              stands={standsMeta}
              standIdByCode={standIdByCode}
              activeStand={activeStandMeta}
              seats={initialSeats.map((s) => ({ ...s, block: Math.max(1, Math.min(4, s.block)) as 1 | 2 | 3 | 4 }))}
              labels={seatLabels}
              holdSeatsAction={onHoldSeatsForm}
              holdGeneralAction={onHoldGeneralForm}
              basePath={basePath}
            />
          ) : null}
        </>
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
