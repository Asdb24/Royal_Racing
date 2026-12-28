'use client';

import { Course, sourcedSurfaceOrder, type CourseDirection, type CourseSurface, type StandCode } from '@/ui/course';
import type { StandSummary } from '@/ui/seats/types';
import { CourseTrackOverlay } from './course-track-overlay';
import { useScrolledStand } from './use-scrolled-stand';

export interface StandDiagramProps {
  venueSlug: string;
  surfaces: readonly CourseSurface[];
  direction: CourseDirection;
  stands: readonly StandSummary[];
  priceTexts: Partial<Record<StandCode, string>>;
  visibleStands: readonly StandCode[];
  selectedStand: StandCode;
  hoveredStand: StandCode | null;
  onSelect: (code: StandCode) => void;
  onHover: (code: StandCode | null) => void;
}

/** The course with its stands. The stretch of track in front of the current stand lights up. */
export function StandDiagram(props: StandDiagramProps) {
  const { direction, hoveredStand, selectedStand, stands } = props;
  const scrolledStand = useScrolledStand(props.visibleStands);

  return (
    <div
      className="rr-stand-stage relative"
      data-highlight-stand={hoveredStand ?? scrolledStand ?? selectedStand}
      data-scroll-stand={scrolledStand ?? undefined}
    >
      <Course
        surfaceOrder={sourcedSurfaceOrder(props.venueSlug)}
        surfaces={props.surfaces}
        direction={direction}
        size="full"
        showStandList={false}
        transitionSlug={props.venueSlug}
        activeStand={hoveredStand}
        selectedStand={selectedStand}
        onStandHover={props.onHover}
        onStandSelect={props.onSelect}
        standHrefFor={(code) => `#stand-${code}`}
        stands={stands.map((stand) => ({
          code: stand.code,
          href: `#stand-${stand.code}`,
          label: stand.name,
          priceText: props.priceTexts[stand.code],
        }))}
      />
      <CourseTrackOverlay direction={direction} hasStands={stands.length > 0} />
    </div>
  );
}
