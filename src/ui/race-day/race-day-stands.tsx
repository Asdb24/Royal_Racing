import { useLocale, useTranslations } from 'next-intl';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { formatMoney } from '@/lib/money';
import type { PublicLotterySummary } from '@/modules/ballot';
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
import { WaitlistNoJsStandNav } from '@/ui/waitlist/waitlist-no-js-stand-nav';
import type { RaceDayWaitlistData } from '@/ui/waitlist/types';
import { resolveRaceDaySaleState, type RaceDaySaleContext } from './sale-state';
import { resolveRaceDayDiscipline } from './race-day-discipline';
import {
  buildBallotStandOptions,
  RaceDayBallotBlock,
  resolveBallotStageOverrides,
  resolveBallotViewMode,
} from './race-day-stands-ballot';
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
  viewerIsDemo?: boolean;
  ballot?: PublicLotterySummary | null;
  waitlistData?: RaceDayWaitlistData | null;
  onHoldSeats?: (input: { raceDayId: number; seatIds: number[]; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldGeneral?: (input: { raceDayId: number; standId: number; count: number; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldBestSeats?: (input: { raceDayId: number; count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldSeatsForm?: (formData: FormData) => Promise<void>;
  onHoldGeneralForm?: (formData: FormData) => Promise<void>;
  onHoldBallotSeats?: (entryId: number, input: { seatIds: number[]; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldBallotGeneral?: (entryId: number, input: { standId: number; count: number; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldBallotSeatsForm?: (formData: FormData) => Promise<void>;
  onHoldBallotGeneralForm?: (formData: FormData) => Promise<void>;
}

const noopHold = async (): Promise<HoldActionResponse> => ({ ok: false, error: { code: 'SALES_CLOSED' } });
const noopForm = async () => undefined;

function buildStandsMeta(
  day: RaceDayDetail,
  initialStands: readonly AvailabilityStandDto[],
  describe: ReturnType<typeof useStandCopy>,
  showReferencePrices: boolean,
  locale: Locale,
) {
  const availByCode = new Map(initialStands.map((s) => [s.standCode, s]));
  const standIdByCode: Partial<Record<StandCode, number>> = {};
  const trackViews: Partial<Record<StandCode, string>> = {};
  const standPriceTexts: Partial<Record<StandCode, string>> = {};
  const standsMeta: StandSummary[] = day.stands.map((stand) => {
    const copy = describe(stand);
    const live = availByCode.get(stand.code);
    standIdByCode[stand.code] = stand.standId;
    trackViews[stand.code] = stand.trackView;
    if (showReferencePrices) standPriceTexts[stand.code] = formatMoney(stand.priceMinor, stand.currency, locale);
    return {
      code: stand.code, kind: stand.kind, name: copy.name, description: copy.capacity,
      priceMinor: live?.priceMinor ?? stand.priceMinor, currency: live?.currency ?? stand.currency,
      covered: stand.covered, viewLabel: copy.view,
      freeCount: live?.free ?? stand.capacity, wheelchairFreeCount: live?.wheelchairFree ?? 0,
      waitlistCount: live?.waitlistCount ?? 0, hasWaitlist: live?.hasWaitlist ?? false,
    };
  });
  return { standsMeta, standIdByCode, trackViews, standPriceTexts };
}

export function RaceDayStands({
  day, saleContext, initialStandCode, initialStands = [], initialSeats = [],
  initialServerTime = '', initialSalesStatus = 'closed', initialSeatIds,
  initialErrorCode, initialTakenIds, initialHoldOrder = null, initialHoldServerTime = null,
  maxTickets = DEFAULT_BOOKING_LIMITS.ticketsPerDay, holdMinutes = DEFAULT_BOOKING_LIMITS.holdMinutes,
  viewerState = 'guest', viewerIsDemo = false, ballot = null, waitlistData = null,
  onHoldSeats = noopHold, onHoldGeneral = noopHold, onHoldBestSeats = noopHold,
  onHoldSeatsForm = noopForm, onHoldGeneralForm = noopForm,
  onHoldBallotSeats = noopHold, onHoldBallotGeneral = noopHold,
  onHoldBallotSeatsForm = noopForm, onHoldBallotGeneralForm = noopForm,
}: RaceDayStandsProps) {
  const t = useTranslations('raceDay');
  const locale = useLocale() as Locale;
  const seatLabels = getSeatLabels(locale);
  const saleState = resolveRaceDaySaleState(
    { ...day, status: initialSalesStatus === 'ballot_only' ? 'ballot_only' : day.status },
    saleContext,
  );
  const discipline = resolveRaceDayDiscipline(day);
  const describe = useStandCopy(day.venue.direction, discipline === 'harness');
  const { standsMeta, standIdByCode, trackViews, standPriceTexts } = buildStandsMeta(
    day, initialStands, describe, saleState.showReferencePrices, locale,
  );

  const resolvedInitialStand =
    initialStandCode && standsMeta.some((s) => s.code === initialStandCode)
      ? initialStandCode
      : standsMeta[0]?.code ?? 'main';
  const activeStandMeta = standsMeta.find((s) => s.code === resolvedInitialStand) ?? standsMeta[0];
  const basePath = localizedPath(locale, `/race-days/${day.slug}`);
  const now = saleContext?.now ?? (initialServerTime ? new Date(initialServerTime) : new Date());
  const ballotMode = resolveBallotViewMode(ballot, now);
  const standOptions = buildBallotStandOptions(day, standsMeta);
  const ov = resolveBallotStageOverrides({
    mode: ballotMode, standsMeta, resolvedInitialStand, activeStandMeta,
    maxTickets, canBuyNow: saleState.canBuyNow,
    onHoldSeats, onHoldGeneral, onHoldSeatsForm, onHoldGeneralForm,
    onHoldBallotSeats, onHoldBallotGeneral, onHoldBallotSeatsForm, onHoldBallotGeneralForm,
  });
  const canWaitlist = (saleState.reason === 'on_sale' || saleState.reason === 'sold_out') && !ov.isWinnerClaim && !ov.isBallotReplacingMap;
  const showNormalNoJsForm = ov.canBook && ov.activeStand !== undefined && !(canWaitlist && ov.activeStand.hasWaitlist);

  return (
    <section aria-labelledby="stands-heading" className="mt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="stands-heading" className="text-[clamp(1.4rem,2.4vw,1.9rem)] font-semibold text-ink">
          {t('standsHeading')}
        </h2>
        {!ov.isBallotReplacingMap ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.95rem] text-muted">
            <Term term="seating">{t('standReserved')}</Term>
            <span>{t('standPickerHint')}</span>
          </p>
        ) : null}
      </div>

      {ov.isWinnerClaim ? null : (
        <div className="mt-2.5 border-l-4 border-ink bg-mist px-4 py-2.5">
          <p className="rr-prose text-[0.95rem] font-medium text-ink">
            {t(`notOnSaleReasons.${saleState.reason}`)}
          </p>
        </div>
      )}

      <RaceDayBallotBlock
        mode={ballotMode}
        ballot={ballot}
        slug={day.slug}
        locale={locale}
        standOptions={standOptions}
        maxTickets={maxTickets}
        viewerState={viewerState}
        viewerIsDemo={viewerIsDemo}
        wonStandName={ov.isWinnerClaim ? ov.activeStand?.name : undefined}
        venueTimezone={day.venue.timezone}
        now={now}
      />

      {ov.isBallotReplacingMap ? null : ov.stands.length > 0 ? (
        <>
          <StandCourseStage
            raceDayId={day.id}
            slug={day.slug}
            locale={locale}
            venueSlug={day.venue.slug}
            surfaces={day.venue.surface}
            direction={day.venue.direction}
            discipline={discipline}
            standsMeta={ov.stands}
            standIdByCode={standIdByCode}
            trackViews={trackViews}
            standPriceTexts={standPriceTexts}
            maxTickets={ov.maxTickets}
            holdMinutes={holdMinutes}
            initialStandCode={ov.initialStand}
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
            viewerIsDemo={viewerIsDemo}
            canBook={ov.canBook}
            canWaitlist={canWaitlist}
            waitlistData={waitlistData}
            ballotClaimMode={ov.isWinnerClaim}
            showPrices={saleState.showReferencePrices}
            signInBasePath={basePath}
            verifyHref={localizedPath(locale, '/verify')}
            onHoldSeats={ov.holdSeats}
            onHoldGeneral={ov.holdGeneral}
            onHoldBestSeats={onHoldBestSeats}
          />
          {showNormalNoJsForm && ov.activeStand ? (
            <NoJsSeatForm
              raceDayId={day.id}
              slug={day.slug}
              locale={locale}
              stands={ov.stands}
              standIdByCode={standIdByCode}
              activeStand={ov.activeStand}
              seats={initialSeats.map((s) => ({ ...s, block: Math.max(1, Math.min(4, s.block)) as 1 | 2 | 3 | 4 }))}
              labels={seatLabels}
              maxTickets={ov.maxTickets}
              ballotEntryId={ballotMode.kind === 'claim_winner' ? ballotMode.entryId : undefined}
              allowWaitlistStand={ov.isWinnerClaim}
              holdSeatsAction={ov.holdSeatsForm}
              holdGeneralAction={ov.holdGeneralForm}
              basePath={basePath}
            />
          ) : canWaitlist && ov.activeStand ? (
            <WaitlistNoJsStandNav stands={ov.stands} activeStandCode={ov.activeStand.code} basePath={basePath} locale={locale} />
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
