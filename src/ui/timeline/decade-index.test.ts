import { describe, expect, it } from 'vitest';
import type { VenueEventItem } from '@/modules/catalog';
import {
  buildDecadeIndex,
  countEventsByKind,
  filterEventsByKind,
  isHistoryIncomplete,
  parseEventKind,
  shouldShowDecadeIndex,
} from './decade-index';

function makeEvent(id: number, year: number, kind: VenueEventItem['kind']): VenueEventItem {
  return {
    id,
    year,
    onDate: null,
    kind,
    titleEn: `Event ${id}`,
    titleJa: `出来事 ${id}`,
    titleVi: `Sự kiện ${id}`,
    summaryEn: 'Summary.',
    summaryJa: '概要。',
    summaryVi: 'Tóm tắt.',
    bodyEn: 'Body.',
    bodyJa: '本文。',
    bodyVi: 'Nội dung.',
    featured: false,
    sourceUrl: 'https://example.com',
    horses: [],
  };
}

describe('parseEventKind', () => {
  it('accepts only known event kinds', () => {
    expect(parseEventKind('shock')).toBe('shock');
    expect(parseEventKind(['founding', 'record'])).toBe('founding');
    expect(parseEventKind('invalid')).toBeUndefined();
    expect(parseEventKind(undefined)).toBeUndefined();
  });
});

describe('filterEventsByKind and countEventsByKind', () => {
  const events = [
    makeEvent(1, 1905, 'founding'),
    makeEvent(2, 1973, 'record'),
    makeEvent(3, 1975, 'shock'),
    makeEvent(4, 2026, 'building'),
  ];

  it('returns all events when kind is undefined and filters accurately otherwise', () => {
    expect(filterEventsByKind(events, undefined)).toHaveLength(4);
    expect(filterEventsByKind(events, 'shock').map((e) => e.id)).toEqual([3]);
    expect(filterEventsByKind(events, 'victory')).toEqual([]);
  });

  it('counts events per kind', () => {
    expect(countEventsByKind(events)).toEqual({
      founding: 1,
      record: 1,
      victory: 0,
      shock: 1,
      building: 1,
    });
  });
});

describe('buildDecadeIndex and thresholds', () => {
  it('groups events by decade in chronological order with unique first-event anchors', () => {
    const events = [
      makeEvent(1, 1905, 'founding'),
      makeEvent(2, 1973, 'record'),
      makeEvent(3, 1973, 'victory'),
      makeEvent(4, 1975, 'shock'),
      makeEvent(5, 2026, 'building'),
    ];
    expect(buildDecadeIndex(events)).toEqual([
      { decade: 1900, anchorId: 'decade-1900', count: 1 },
      { decade: 1970, anchorId: 'decade-1970', count: 3 },
      { decade: 2020, anchorId: 'decade-2020', count: 1 },
    ]);
  });

  it('shows decade index only strictly above 8 milestones', () => {
    expect(shouldShowDecadeIndex(8)).toBe(false);
    expect(shouldShowDecadeIndex(9)).toBe(true);
  });

  it('marks history incomplete when strictly below 8 milestones', () => {
    expect(isHistoryIncomplete(0)).toBe(true);
    expect(isHistoryIncomplete(7)).toBe(true);
    expect(isHistoryIncomplete(8)).toBe(false);
  });
});
