import type { CourseSurface, StandCode } from './course-geometry';
import { surfaceFillVar } from './course-geometry';
import { CourseStandFootprints } from './course-stand-footprints';

export function StraightCourseSvg({
  primarySurface,
  showDetails,
  accessibleLabel,
  decorative,
  standLabels,
  standCodes,
  disabledStandCodes,
  activeStand,
  selectedStand,
  onStandHover,
  onStandSelect,
  standHrefFor,
}: {
  primarySurface: CourseSurface;
  showDetails: boolean;
  accessibleLabel: string;
  decorative: boolean;
  standLabels?: Partial<Record<StandCode, string>>;
  standCodes?: readonly StandCode[];
  disabledStandCodes?: ReadonlySet<StandCode>;
  activeStand?: StandCode | null;
  selectedStand?: StandCode | null;
  onStandHover?: (code: StandCode | null) => void;
  onStandSelect?: (code: StandCode) => void;
  standHrefFor?: (code: StandCode) => string;
}) {
  const hasInteractiveStands = showDetails && standCodes && standCodes.length > 0;
  return (
    <svg
      viewBox={hasInteractiveStands ? '92 140 1016 240' : '92 140 1016 220'}
      role={decorative ? undefined : hasInteractiveStands ? 'group' : 'img'}
      aria-label={decorative ? undefined : accessibleLabel}
      aria-hidden={decorative ? true : undefined}
      className="block h-auto w-full"
    >
      <rect x="160" y="218" width="880" height="84" fill={surfaceFillVar(primarySurface)} />
      <rect x="430" y="218" width="16" height="84" fill="var(--color-ink)" fillOpacity="0.12" />
      <rect x="680" y="218" width="26" height="84" fill="var(--color-ink)" fillOpacity="0.12" />
      <line x1="160" y1="218" x2="1040" y2="218" stroke="var(--color-ink)" strokeWidth="2.4" />
      <line x1="160" y1="302" x2="1040" y2="302" stroke="var(--color-ink)" strokeWidth="2.4" />
      <line x1="196" y1="208" x2="196" y2="312" stroke="var(--color-ink)" strokeWidth="3.2" />
      <path d="M430 218 V302 M446 218 V302" stroke="var(--color-ink)" strokeWidth="1.4" strokeDasharray="5 5" />
      <path d="M680 218 V302 M706 218 V302" stroke="var(--color-ink)" strokeWidth="1.4" strokeDasharray="5 5" />
      <path
        d="M270 260 H370 M354 246 L372 260 L354 274"
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth={showDetails ? 3.2 : 4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line x1="990" y1="212" x2="990" y2="308" stroke="var(--color-finish)" strokeWidth="5" />
      <line x1="990" y1="212" x2="990" y2="180" stroke="var(--color-ink)" strokeWidth="2.4" />
      <circle cx="990" cy="174" r="9" fill="var(--color-finish)" />
      {hasInteractiveStands ? (
        <CourseStandFootprints
          codes={standCodes}
          labels={standLabels}
          disabledCodes={disabledStandCodes}
          activeStand={activeStand}
          selectedStand={selectedStand}
          onStandHover={onStandHover}
          onStandSelect={onStandSelect}
          standHrefFor={standHrefFor}
          baseY={324}
        />
      ) : null}
    </svg>
  );
}
