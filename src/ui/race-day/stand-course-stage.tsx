'use client';

import type { Locale } from '@/i18n/routing';
import { Course, type CourseDirection, type CourseSurface, type StandCode } from '@/ui/course';
import { RaceDayBooking, type HoldActionResponse } from '@/ui/seats/race-day-booking';
import type { StandSummary, TrackDiscipline, TrackSurface } from '@/ui/seats/types';
import type { AvailabilityPayload, AvailabilitySeatDto, AvailabilityStandDto } from '@/ui/seats/use-availability-poll';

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
  initialStandCode: StandCode;
  initialStands: readonly AvailabilityStandDto[];
  initialSeats: readonly AvailabilitySeatDto[];
  initialServerTime: string;
  initialSalesStatus: AvailabilityPayload['salesStatus'];
  initialSeatIds?: readonly number[];
  initialErrorCode?: string | null;
  initialTakenIds?: readonly number[];
  viewerState: 'guest' | 'unverified' | 'verified';
  canBook: boolean;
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
      initialStandCode={props.initialStandCode}
      initialStands={props.initialStands}
      initialSeats={props.initialSeats}
      initialServerTime={props.initialServerTime}
      initialSalesStatus={props.initialSalesStatus}
      initialSeatIds={props.initialSeatIds}
      initialErrorCode={props.initialErrorCode}
      initialTakenIds={props.initialTakenIds}
      viewerState={props.viewerState}
      canBook={props.canBook}
      signInBasePath={props.signInBasePath}
      verifyHref={props.verifyHref}
      onHoldSeats={props.onHoldSeats}
      onHoldGeneral={props.onHoldGeneral}
      onHoldBestSeats={props.onHoldBestSeats}
      courseSlot={({ selectedStand, hoveredStand, onSelect, onHover }) => (
        <Course
          surfaces={props.surfaces}
          direction={props.direction}
          size="full"
          showStandList={false}
          transitionSlug={props.venueSlug}
          activeStand={hoveredStand}
          selectedStand={selectedStand}
          onStandHover={onHover}
          onStandSelect={onSelect}
          standHrefFor={(code) => `#stand-${code}`}
          stands={props.standsMeta.map((stand) => ({
            code: stand.code,
            href: `#stand-${stand.code}`,
            label: stand.name,
            priceText: props.standPriceTexts[stand.code],
          }))}
        />
      )}
    />
  );
}
