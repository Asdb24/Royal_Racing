'use client';

import type { Locale } from '@/i18n/routing';
import type { CourseDirection, CourseSurface, StandCode } from '@/ui/course';
import type { HoldBarOrder } from '@/ui/seats/hold-bar';
import { RaceDayBooking, type HoldActionResponse } from '@/ui/seats/race-day-booking';
import type { StandSummary, TrackDiscipline, TrackSurface } from '@/ui/seats/types';
import type { AvailabilityPayload, AvailabilitySeatDto, AvailabilityStandDto } from '@/ui/seats/use-availability-poll';
import type { RaceDayWaitlistData } from '@/ui/waitlist/types';
import { StandDiagram } from './stand-diagram';

export interface StandCourseStageProps {
  raceDayId: number;
  slug: string;
  locale: Locale;
  venueSlug: string;
  surfaces: readonly CourseSurface[];
  direction: CourseDirection;
  discipline: TrackDiscipline;
  standsMeta: readonly StandSummary[];
  standIdByCode: Partial<Record<StandCode, number>>;
  trackViews: Partial<Record<StandCode, string>>;
  standPriceTexts: Partial<Record<StandCode, string>>;
  maxTickets: number;
  holdMinutes?: number;
  initialStandCode: StandCode;
  initialStands: readonly AvailabilityStandDto[];
  initialSeats: readonly AvailabilitySeatDto[];
  initialServerTime: string;
  initialSalesStatus: AvailabilityPayload['salesStatus'];
  initialSeatIds?: readonly number[];
  initialErrorCode?: string | null;
  initialTakenIds?: readonly number[];
  initialHoldOrder?: HoldBarOrder | null;
  initialHoldServerTime?: string | null;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo?: boolean;
  canBook: boolean;
  canWaitlist?: boolean;
  waitlistData?: RaceDayWaitlistData | null;
  ballotClaimMode?: boolean;
  showPrices: boolean;
  signInBasePath: string;
  verifyHref: string;
  onHoldSeats: (input: { raceDayId: number; seatIds: number[]; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldGeneral: (input: { raceDayId: number; standId: number; count: number; locale: Locale }) => Promise<HoldActionResponse>;
  onHoldBestSeats: (input: { raceDayId: number; count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean; locale: Locale }) => Promise<HoldActionResponse>;
}

export function StandCourseStage(props: StandCourseStageProps) {
  const primarySurface: TrackSurface = props.surfaces.includes('turf') && props.surfaces[0] === 'turf'
    ? 'turf'
    : 'dirt';

  return (
    <RaceDayBooking
      raceDayId={props.raceDayId}
      slug={props.slug}
      locale={props.locale}
      standsMeta={props.standsMeta}
      standIdByCode={props.standIdByCode}
      trackViews={props.trackViews}
      surface={primarySurface}
      direction={props.direction}
      discipline={props.discipline}
      maxTickets={props.maxTickets}
      holdMinutes={props.holdMinutes}
      initialStandCode={props.initialStandCode}
      initialStands={props.initialStands}
      initialSeats={props.initialSeats}
      initialServerTime={props.initialServerTime}
      initialSalesStatus={props.initialSalesStatus}
      initialSeatIds={props.initialSeatIds}
      initialErrorCode={props.initialErrorCode}
      initialTakenIds={props.initialTakenIds}
      initialHoldOrder={props.initialHoldOrder}
      initialHoldServerTime={props.initialHoldServerTime}
      viewerState={props.viewerState}
      viewerIsDemo={props.viewerIsDemo}
      canBook={props.canBook}
      canWaitlist={props.canWaitlist}
      waitlistData={props.waitlistData}
      ballotClaimMode={props.ballotClaimMode}
      showPrices={props.showPrices}
      signInBasePath={props.signInBasePath}
      verifyHref={props.verifyHref}
      onHoldSeats={props.onHoldSeats}
      onHoldGeneral={props.onHoldGeneral}
      onHoldBestSeats={props.onHoldBestSeats}
      courseSlot={(focus) => (
        <StandDiagram
          venueSlug={props.venueSlug}
          surfaces={props.surfaces}
          direction={props.direction}
          stands={props.standsMeta}
          priceTexts={props.standPriceTexts}
          {...focus}
        />
      )}
    />
  );
}
