export type CourseSurface = 'dirt' | 'turf' | 'synthetic' | 'jump';
export type CourseDirection = 'left' | 'right' | 'straight';
export type StandCode = 'bend' | 'main' | 'finish' | 'standing';

export interface StandFootprint {
  code: StandCode;
  x: number;
  width: number;
}

export interface JumpMarker {
  x: number;
  y1: number;
  y2: number;
}

export interface CourseOverlayGeometry {
  jumpMarkers: JumpMarker[];
  arrow: { x1: number; y1: number; x2: number; y2: number };
  finishX: number;
}

const TRACK_CENTER_Y = 273;
const LEFT_X = 330;
const RIGHT_X = 870;
const VIEWBOX_MIRROR_SUM = 1200;

export const BASE_OVAL_RADIUS = 182;

export const COURSE_JUMP_MARKERS: readonly JumpMarker[] = [
  { x: 500, y1: 74, y2: 108 },
  { x: 680, y1: 74, y2: 108 },
  { x: 440, y1: 438, y2: 472 },
];

export const COURSE_DIRECTION_ARROW = {
  x1: 545,
  y1: 441,
  x2: 618,
  y2: 469,
} as const;

export const COURSE_FINISH_X = 840;

export function getCourseOverlayGeometry(
  direction: 'left' | 'right',
): CourseOverlayGeometry {
  if (direction === 'left') {
    return {
      jumpMarkers: COURSE_JUMP_MARKERS.map((m) => ({ ...m })),
      arrow: { ...COURSE_DIRECTION_ARROW },
      finishX: COURSE_FINISH_X,
    };
  }
  return {
    jumpMarkers: COURSE_JUMP_MARKERS.map((m) => ({
      x: VIEWBOX_MIRROR_SUM - m.x,
      y1: m.y1,
      y2: m.y2,
    })),
    arrow: {
      x1: VIEWBOX_MIRROR_SUM - COURSE_DIRECTION_ARROW.x2,
      y1: COURSE_DIRECTION_ARROW.y1,
      x2: VIEWBOX_MIRROR_SUM - COURSE_DIRECTION_ARROW.x1,
      y2: COURSE_DIRECTION_ARROW.y2,
    },
    finishX: VIEWBOX_MIRROR_SUM - COURSE_FINISH_X,
  };
}

export function buildOvalRingPath(radius: number): string {
  const bottom = TRACK_CENTER_Y + radius;
  const top = TRACK_CENTER_Y - radius;
  return `M${LEFT_X} ${bottom}H${RIGHT_X}A${radius} ${radius} 0 0 0 ${RIGHT_X} ${top}H${LEFT_X}A${radius} ${radius} 0 0 0 ${LEFT_X} ${bottom}Z`;
}

export function resolveCourseSurfaces(
  surfaces: readonly CourseSurface[],
  outerToInner?: readonly CourseSurface[],
): CourseSurface[] {
  const unique = new Set<CourseSurface>(surfaces);
  if (unique.size === 0) return ['dirt'];

  const hasJump = unique.has('jump');
  unique.delete('jump');

  if (outerToInner && outerToInner.length > 0) {
    const ordered: CourseSurface[] = [];
    for (const item of outerToInner) {
      if (item !== 'jump' && unique.has(item)) {
        ordered.push(item);
        unique.delete(item);
      }
    }
    for (const remaining of unique) {
      ordered.push(remaining);
    }
    if (hasJump) ordered.push('jump');
    return ordered;
  }

  const defaultOrder: readonly CourseSurface[] = ['turf', 'synthetic', 'dirt'];
  const ordered = defaultOrder.filter((item) => unique.has(item));
  if (hasJump) ordered.push('jump');
  return ordered;
}

export function surfaceFillVar(surface: CourseSurface): string {
  if (surface === 'turf') return 'var(--rr-track-turf)';
  if (surface === 'synthetic') return 'var(--rr-track-synthetic)';
  return 'var(--rr-track-dirt)';
}

const STAND_WEIGHTS: Record<StandCode, number> = {
  bend: 3,
  main: 4,
  finish: 3,
  standing: 2.4,
};

export function standFootprintSegments(
  codes: readonly StandCode[],
): StandFootprint[] {
  if (codes.length === 0) return [];
  const startX = 350;
  const totalWidth = 500;
  const gap = 10;
  const usableWidth = totalWidth - gap * Math.max(0, codes.length - 1);
  const weightSum = codes.reduce((acc, code) => acc + STAND_WEIGHTS[code], 0);

  let cursor = startX;
  return codes.map((code) => {
    const width = (STAND_WEIGHTS[code] / weightSum) * usableWidth;
    const segment: StandFootprint = {
      code,
      x: Math.round(cursor * 10) / 10,
      width: Math.round(width * 10) / 10,
    };
    cursor += width + gap;
    return segment;
  });
}
