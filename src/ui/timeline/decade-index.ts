import type { VenueEventItem } from '@/modules/catalog';

export type EventKind = VenueEventItem['kind'];

export const EVENT_KINDS: readonly EventKind[] = [
  'founding',
  'record',
  'victory',
  'shock',
  'building',
];

export const HISTORY_INCOMPLETE_THRESHOLD = 8;
export const DECADE_INDEX_THRESHOLD = 8;

const VALID_KINDS = new Set<EventKind>(EVENT_KINDS);

export function parseEventKind(raw: string | string[] | undefined): EventKind | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const normalized = value?.trim().toLowerCase() as EventKind | undefined;
  return normalized && VALID_KINDS.has(normalized) ? normalized : undefined;
}

export function filterEventsByKind(
  events: readonly VenueEventItem[],
  kind?: EventKind,
): VenueEventItem[] {
  if (!kind) return [...events];
  return events.filter((event) => event.kind === kind);
}

export function countEventsByKind(
  events: readonly VenueEventItem[],
): Record<EventKind, number> {
  const counts: Record<EventKind, number> = {
    founding: 0,
    record: 0,
    victory: 0,
    shock: 0,
    building: 0,
  };
  for (const event of events) {
    counts[event.kind] += 1;
  }
  return counts;
}

export interface DecadeEntry {
  decade: number;
  anchorId: string;
  count: number;
}

export function buildDecadeIndex(events: readonly VenueEventItem[]): DecadeEntry[] {
  const byDecade = new Map<number, number>();
  for (const event of events) {
    const decade = Math.floor(event.year / 10) * 10;
    byDecade.set(decade, (byDecade.get(decade) ?? 0) + 1);
  }
  return [...byDecade.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([decade, count]) => ({
      decade,
      anchorId: `decade-${decade}`,
      count,
    }));
}

export function isHistoryIncomplete(totalEventCount: number): boolean {
  return totalEventCount < HISTORY_INCOMPLETE_THRESHOLD;
}

export function shouldShowDecadeIndex(displayedEventCount: number): boolean {
  return displayedEventCount > DECADE_INDEX_THRESHOLD;
}
