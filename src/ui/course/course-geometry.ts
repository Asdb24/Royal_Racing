export type CourseSurface = 'dirt' | 'turf' | 'synthetic' | 'jump';
export type CourseDirection = 'left' | 'right' | 'straight';
export type StandCode = 'bend' | 'main' | 'finish' | 'standing';

export interface StandFootprint {
  code: StandCode;
  x: number;
  width: number;
}

const TRACK_CENTER_Y = 273;
const LEFT_X = 330;
const RIGHT_X = 870;

export const BASE_OVAL_RADIUS = 182;

export function buildOvalRingPath(radius: number): string {
  const bottom = TRACK_CENTER_Y + radius;
  const top = TRACK_CENTER_Y - radius;
  return `M${LEFT_X} ${bottom}H${RIGHT_X}A${radius} ${radius} 0 0 0 ${RIGHT_X} ${top}H${LEFT_X}A${radius} ${radius} 0 0 0 ${LEFT_X} ${bottom}Z`;
}

export function resolveCourseSurfaces(
  surfaces: readonly CourseSurface[],
): CourseSurface[] {
  const unique = new Set<CourseSurface>(surfaces);
  if (unique.size === 0) return ['dirt'];

  const order: readonly CourseSurface[] = ['turf', 'synthetic', 'dirt', 'jump'];
  return order.filter((item) => unique.has(item));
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
