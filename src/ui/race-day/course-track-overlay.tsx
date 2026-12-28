import type { CourseDirection, StandCode } from '@/ui/course';

export interface TrackOverlaySegment {
  code: StandCode;
  d: string;
  strokeWidth: number;
  stroke: string;
}

export interface TrackOverlaySpec {
  viewBox: string;
  mirrored: boolean;
  segments: readonly TrackOverlaySegment[];
}

const OVAL_SEGMENTS: readonly TrackOverlaySegment[] = [
  {
    code: 'bend',
    d: 'M164 345 A182 182 0 0 0 330 455 H430',
    strokeWidth: 26,
    stroke: 'var(--color-turf)',
  },
  {
    code: 'main',
    d: 'M400 455 H750',
    strokeWidth: 28,
    stroke: 'var(--color-turf)',
  },
  {
    code: 'finish',
    d: 'M720 455 H890',
    strokeWidth: 28,
    stroke: 'var(--color-finish)',
  },
  {
    code: 'standing',
    d: 'M350 470 H860',
    strokeWidth: 18,
    stroke: 'var(--color-turf)',
  },
];

const STRAIGHT_SEGMENTS: readonly TrackOverlaySegment[] = [
  {
    code: 'bend',
    d: 'M196 260 H510',
    strokeWidth: 28,
    stroke: 'var(--color-turf)',
  },
  {
    code: 'main',
    d: 'M530 260 H790',
    strokeWidth: 28,
    stroke: 'var(--color-turf)',
  },
  {
    code: 'finish',
    d: 'M820 260 H1005',
    strokeWidth: 28,
    stroke: 'var(--color-finish)',
  },
  {
    code: 'standing',
    d: 'M196 290 H1005',
    strokeWidth: 18,
    stroke: 'var(--color-turf)',
  },
];

export function getTrackOverlaySpec(
  direction: CourseDirection,
  hasStands: boolean,
): TrackOverlaySpec {
  if (direction === 'straight') {
    return {
      viewBox: hasStands ? '92 140 1016 240' : '92 140 1016 220',
      mirrored: false,
      segments: STRAIGHT_SEGMENTS,
    };
  }
  return {
    viewBox: hasStands ? '92 24 1016 530' : '92 24 1016 496',
    mirrored: direction === 'right',
    segments: OVAL_SEGMENTS,
  };
}

export function CourseTrackOverlay({
  direction,
  hasStands,
}: {
  direction: CourseDirection;
  hasStands: boolean;
}) {
  const spec = getTrackOverlaySpec(direction, hasStands);
  return (
    <svg
      viewBox={spec.viewBox}
      aria-hidden="true"
      className="rr-track-overlay pointer-events-none absolute top-0 left-0 block h-auto w-full"
    >
      <g transform={spec.mirrored ? 'translate(1200 0) scale(-1 1)' : undefined}>
        {spec.segments.map((seg) => (
          <path
            key={seg.code}
            data-track-seg={seg.code}
            className="rr-track-seg"
            d={seg.d}
            fill="none"
            stroke={seg.stroke}
            strokeWidth={seg.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
    </svg>
  );
}
