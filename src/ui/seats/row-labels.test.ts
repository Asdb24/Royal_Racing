import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SEAT_HIT_WIDTH, SEAT_LAYOUT, getBlockViewBox } from './geometry';
import { getSeatLabels } from './labels';
import { SeatMap } from './seat-map';
import type { SeatItem } from './types';

function makeSeats(): SeatItem[] {
  return SEAT_LAYOUT.seats.map((pos, idx) => ({
    id: idx + 1, row: pos.row, number: pos.number, block: pos.block, type: 'standard', state: 'free',
  }));
}

function renderMap(extra: Partial<Parameters<typeof SeatMap>[0]> = {}) {
  return renderToStaticMarkup(createElement(SeatMap, {
    seats: makeSeats(), selectedIds: new Set<number | string>(), standName: 'Main Grandstand',
    locale: 'en', surface: 'turf', labels: getSeatLabels('en'), onToggleSeat: vi.fn(),
    showZoomControls: false, ...extra,
  }));
}

describe('Item 1: curved row labels on both edges + aisles and active row highlight', () => {
  it('places labels on both edges and every aisle following the curve so E9 aligns with E', () => {
    const html = renderMap();
    const eTextTags = [...html.matchAll(/<text[^>]*data-row-label="E"[^>]*>/g)].map((m) => m[0]);
    expect(eTextTags.length).toBe(5);
    const aisle2Tag = eTextTags.find((tag) => tag.includes('data-slot="aisle-2"'));
    expect(aisle2Tag).toBeDefined();
    const e9 = SEAT_LAYOUT.byKey.get('E9')!;
    const f9 = SEAT_LAYOUT.byKey.get('F9')!;
    const aisle2Y = Number(aisle2Tag!.match(/\by="([^"]+)"/)![1]);
    expect(Math.abs(aisle2Y - e9.y)).toBeLessThan(3);
    expect(Math.abs(aisle2Y - e9.y)).toBeLessThan(Math.abs(aisle2Y - f9.y));
  });

  it('keeps zoomed block touch targets >= 44px at 320px and highlights selected seat row', () => {
    for (const block of [1, 2, 3, 4] as const) {
      expect((SEAT_HIT_WIDTH / getBlockViewBox(block).width) * 284).toBeGreaterThanOrEqual(44);
    }
    const e9Seat = makeSeats().find((s) => s.row === 'E' && s.number === 9)!;
    const html = renderMap({ selectedIds: new Set<number | string>([e9Seat.id]) });
    expect(html).toContain('data-row-highlight="E"');
    expect(html).toMatch(/data-row-label="E"[^>]*data-active="true"/);
  });

  it('renders both edges and aisles for straight track seat maps', () => {
    const html = renderMap({ standName: 'Second hill stand', surface: 'dirt', trackShape: 'straight' });
    expect([...html.matchAll(/data-row-label="A"/g)].length).toBe(5);
  });
});
