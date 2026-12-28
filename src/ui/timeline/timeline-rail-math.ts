export interface TimelineEventRef {
  id: number;
  year: number;
  kind: 'founding' | 'record' | 'victory' | 'shock' | 'building';
  featured: boolean;
}

export interface TimelineYearStop {
  year: number;
  anchorId: string;
  hasShock: boolean;
  hasFeatured: boolean;
  firstIndex: number;
}

export interface TimelineRailInput {
  scrollY: number;
  viewportHeight: number;
  railTop: number;
  railHeight: number;
  itemOffsets: readonly number[];
}

export interface TimelineRailState {
  progress: number;
  reachedCount: number;
  activeIndex: number;
}

const MIN_RAIL_PROGRESS = 0.04;
const READING_HORIZON_RATIO = 0.42;

export function extractTimelineYears(events: readonly TimelineEventRef[]): TimelineYearStop[] {
  const byYear = new Map<number, TimelineYearStop>();
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]!;
    const existing = byYear.get(event.year);
    if (existing) {
      if (event.kind === 'shock') existing.hasShock = true;
      if (event.featured) existing.hasFeatured = true;
      continue;
    }
    byYear.set(event.year, {
      year: event.year,
      anchorId: `year-${event.year}`,
      hasShock: event.kind === 'shock',
      hasFeatured: event.featured,
      firstIndex: i,
    });
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

export function computeTimelineRailState({
  scrollY,
  viewportHeight,
  railTop,
  railHeight,
  itemOffsets,
}: TimelineRailInput): TimelineRailState {
  if (!Number.isFinite(railHeight) || railHeight <= 0) {
    return { progress: 1, reachedCount: itemOffsets.length, activeIndex: itemOffsets.length - 1 };
  }

  const horizon = scrollY + viewportHeight * READING_HORIZON_RATIO;
  const rawProgress = (horizon - railTop) / railHeight;
  const progress = Math.min(1, Math.max(MIN_RAIL_PROGRESS, Number.isFinite(rawProgress) ? rawProgress : MIN_RAIL_PROGRESS));

  let reachedCount = 0;
  let activeIndex = -1;
  for (let i = 0; i < itemOffsets.length; i += 1) {
    if (itemOffsets[i]! <= horizon) {
      reachedCount = i + 1;
      activeIndex = i;
    }
  }

  return { progress, reachedCount, activeIndex };
}
