import { useLocale, useTranslations } from 'next-intl';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { formatMoney } from '@/lib/money';
import type { RaceDayDetail } from '@/modules/race-days';
import { Course, sourcedSurfaceOrder, type StandCode } from '@/ui/course';
import { getSeatLabels } from '@/ui/seats/labels';
import type { HoldBarOrder } from '@/ui/seats/hold-bar';
import { NoJsSeatForm } from '@/ui/seats/no-js-seat-form';
import type { HoldActionResponse } from '@/ui/seats/race-day-booking';
import type { StandSummary } from '@/ui/seats/types';
import type { AvailabilityPayload, AvailabilitySeatDto, AvailabilityStandDto } from '@/ui/seats/use-availability-poll';
import { useStandCopy } from '@/ui/stands';
import { Term } from '@/ui/term';
import { resolveRaceDaySaleState, type RaceDaySaleContext } from './sale-state';
import { resolveRaceDayDiscipline } from './race-day-discipline';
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
  initialHoldOrder?: HoldBarOrder | null;
  initialHoldServerTime?: string | null;
  maxTickets?: number;
  holdMinutes?: number;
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
  initialHoldOrder = null,
  initialHoldServerTime = null,
  maxTickets = DEFAULT_BOOKING_LIMITS.ticketsPerDay,
  holdMinutes = DEFAULT_BOOKING_LIMITS.holdMinutes,
  viewerState = 'guest',
  onHoldSeats = noopHold,
  onHoldGeneral = noopHold,
  onHoldBestSeats = noopHold,
  onHoldSeatsForm = noopForm,
  onHoldGeneralForm = noopForm,
}: RaceDayStandsProps) {
  const t = useTranslations('raceDay');
  const locale = useLocale() as Locale;
  const seatLabels = getSeatLabels(locale);
  const saleState = resolveRaceDaySaleState(day, saleContext);
  const discipline = resolveRaceDayDiscipline(day);
  const describe = useStandCopy(day.venue.direction, discipline === 'harness');

  const availByCode = new Map(initialStands.map((s) => [s.standCode, s]));
  const standIdByCode: Partial<Record<StandCode, number>> = {};
  const trackViews: Partial<Record<StandCode, string>> = {};
  const standPriceTexts: Partial<Record<StandCode, string>> = {};

  const standsMeta: StandSummary[] = day.stands.map((stand) => {
    const copy = describe(stand);
    const live = availByCode.get(stand.code);
    standIdByCode[stand.code] = stand.standId;
    trackViews[stand.code] = stand.trackView;
    if (saleState.showReferencePrices) standPriceTexts[stand.code] = formatMoney(stand.priceMinor, stand.currency, locale);
    return {
      code: stand.code,
      kind: stand.kind,
      name: copy.name,
      description: copy.capacity,
      priceMinor: live?.priceMinor ?? stand.priceMinor,
      currency: live?.currency ?? stand.currency,
      covered: stand.covered,
      viewLabel: copy.view,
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
            holdMinutes={holdMinutes}
            initialStandCode={resolvedInitialStand}
            initialStands={initialStands}
            initialSeats={initialSeats}
            initialServerTime={initialServerTime}
            initialSalesStatus={initialSalesStatus}
            initialSeatIds={initialSeatIds}
            initialErrorCode={initialErrorCode}
            initialTakenIds={initialTakenIds}
            initialHoldOrder={initialHoldOrder}
            initialHoldServerTime={initialHoldServerTime}
            viewerState={viewerState}
            canBook={saleState.canBuyNow}
            showPrices={saleState.showReferencePrices}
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
              maxTickets={maxTickets}
              holdSeatsAction={onHoldSeatsForm}
              holdGeneralAction={onHoldGeneralForm}
              basePath={basePath}
            />
          ) : null}
        </>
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
