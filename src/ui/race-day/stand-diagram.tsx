'use client';

import { Course, sourcedSurfaceOrder, type CourseDirection, type CourseSurface, type StandCode } from '@/ui/course';
import type { StandSummary } from '@/ui/seats/types';
import { CourseTrackOverlay } from './course-track-overlay';
import { StandDiagramCaption } from './stand-diagram-caption';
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
  const { direction, hoveredStand, selectedStand, stands, visibleStands } = props;
  const scrolledStand = useScrolledStand(visibleStands);
  const hasVisibleStands = visibleStands.length > 0;
  const safeHovered = hoveredStand && visibleStands.includes(hoveredStand) ? hoveredStand : null;
  const safeScrolled = scrolledStand && visibleStands.includes(scrolledStand) ? scrolledStand : null;
  const previewStand = safeHovered ?? safeScrolled;
  const visibleSelected = visibleStands.includes(selectedStand) ? selectedStand : undefined;
  const highlightStand = hasVisibleStands ? (previewStand ?? visibleSelected ?? visibleStands[0]) : undefined;
  const activeStandObj = highlightStand ? stands.find((s) => s.code === highlightStand) : undefined;

  return (
    <div
      className="rr-stand-stage"
      data-highlight-stand={highlightStand}
      data-scroll-stand={safeHovered ? undefined : (safeScrolled ?? undefined)}
    >
      <div className="rr-stand-tilt relative">
        <Course
          surfaceOrder={sourcedSurfaceOrder(props.venueSlug)}
          surfaces={props.surfaces}
          direction={direction}
          size="full"
          showStandList={false}
          transitionSlug={props.venueSlug}
          activeStand={highlightStand && highlightStand !== visibleSelected ? highlightStand : null}
          selectedStand={visibleSelected}
          onStandHover={(code) => { if (!code || visibleStands.includes(code)) props.onHover(code); }}
          onStandSelect={(code) => { if (visibleStands.includes(code)) props.onSelect(code); }}
          standHrefFor={(code) => `#stand-${code}`}
          stands={stands.map((stand) => ({
            code: stand.code,
            href: `#stand-${stand.code}`,
            label: stand.name,
            priceText: props.priceTexts[stand.code],
            disabled: !visibleStands.includes(stand.code),
          }))}
        />
        <CourseTrackOverlay direction={direction} hasStands={stands.length > 0} />
      </div>
      <StandDiagramCaption
        stand={activeStandObj}
        priceText={activeStandObj ? props.priceTexts[activeStandObj.code] : undefined}
        isSelected={Boolean(activeStandObj && activeStandObj.code === visibleSelected)}
      />
    </div>
  );
}
