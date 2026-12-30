import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as syncMod from './timeline-year-bar-sync';

describe('timeline-year-bar-sync chrome (M14)', () => {
  it('does not export scrollPillIntoBarView', () => {
    expect('scrollPillIntoBarView' in syncMod).toBe(false);
  });

  it('progressively shifts year bar in the header approach band (C12)', () => {
    const bar = {
      el: {
        dataset: {} as Record<string, string>,
        style: { setProperty: () => {} },
      } as unknown as HTMLElement,
      readout: null,
      list: null,
      pills: [],
      pillCenters: [],
      listWidth: 0,
      maxScroll: 0,
      top: 500,
      stuck: null,
      headerShown: null,
      shift: -1,
      activeIdx: 0,
    };
    const header = { dataset: { hidden: 'false' } } as unknown as HTMLElement;

    syncMod.syncYearBarChrome(bar, header, 84, 400);
    expect(bar.stuck).toBe(false);
    expect(bar.shift).toBe(0);
    expect(bar.headerShown).toBe(false);

    syncMod.syncYearBarChrome(bar, header, 84, 450);
    expect(bar.stuck).toBe(false);
    expect(bar.shift).toBe(34);
    expect(bar.headerShown).toBe(true);

    syncMod.syncYearBarChrome(bar, header, 84, 520);
    expect(bar.stuck).toBe(true);
    expect(bar.shift).toBe(84);
    expect(bar.headerShown).toBe(true);

    header.dataset.hidden = 'true';
    syncMod.syncYearBarChrome(bar, header, 84, 600);
    expect(bar.shift).toBe(0);
    expect(bar.headerShown).toBe(false);
  });
});

describe('timeline-year-bar-sync click guards (C17)', () => {
  it('ignores modifier clicks, non-primary button, and defaultPrevented on year pills (C17)', () => {
    const listeners = new Map<string, (e: MouseEvent) => void>();
    const barEl = {
      addEventListener: (type: string, fn: (e: MouseEvent) => void) => listeners.set(type, fn),
      removeEventListener: () => {},
    } as unknown as HTMLElement;
    const pill = {
      dataset: { year: '1990', active: 'false' },
      setAttribute: () => {},
      removeAttribute: () => {},
    } as unknown as HTMLAnchorElement;
    const bar = {
      el: barEl,
      readout: null,
      list: null,
      pills: [pill],
      pillCenters: [0],
      listWidth: 0,
      maxScroll: 0,
      top: 0,
      stuck: null,
      headerShown: null,
      shift: 0,
      activeIdx: 0,
    };
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { hash: '' }, addEventListener: () => {}, removeEventListener: () => {} },
    });
    const selected: string[] = [];
    const detach = syncMod.attachManualYearSync(barEl, () => bar, (year) => selected.push(year));
    const onClick = listeners.get('click')!;
    const makeEvt = (overrides: Partial<MouseEvent>) =>
      ({
        button: 0,
        defaultPrevented: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: { closest: () => pill },
        ...overrides,
      }) as unknown as MouseEvent;

    onClick(makeEvt({ ctrlKey: true }));
    onClick(makeEvt({ metaKey: true }));
    onClick(makeEvt({ shiftKey: true }));
    onClick(makeEvt({ altKey: true }));
    onClick(makeEvt({ button: 1 }));
    onClick(makeEvt({ defaultPrevented: true }));
    expect(selected).toEqual([]);

    onClick(makeEvt({}));
    expect(selected).toEqual(['1990']);
    detach();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
  });
});

describe('timeline-year-bar-sync address changes (M14)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function mountBar() {
    const listeners = new Map<string, (event?: unknown) => void>();
    const listen = {
      addEventListener: (type: string, fn: (event?: unknown) => void) => listeners.set(type, fn),
      removeEventListener: () => {},
    };
    const location = { hash: '' };
    vi.stubGlobal('window', { location, ...listen });
    const pills = ['1933', '1990'].map(
      (year) => ({ dataset: { year }, setAttribute: () => {}, removeAttribute: () => {} }) as unknown as HTMLAnchorElement,
    );
    const bar = {
      el: listen as unknown as HTMLElement, readout: null, list: null, pills, pillCenters: [0, 0], listWidth: 0,
      maxScroll: 0, top: 0, stuck: null, headerShown: null, shift: 0, activeIdx: 0,
    };
    const selected: string[] = [];
    syncMod.attachManualYearSync(bar.el, () => bar, (year) => selected.push(year));
    return {
      selected,
      click: (index: number) => listeners.get('click')!({ button: 0, target: { closest: () => pills[index] } }),
      goTo: (hash: string) => {
        location.hash = hash;
        listeners.get('hashchange')!();
      },
    };
  }

  it('selects a clicked year once, however late the browser announces the new address', () => {
    const { selected, click, goTo } = mountBar();
    click(0);
    goTo('#year-1933');
    expect(selected).toEqual(['1933']);
  });

  it('still follows the back and forward buttons after a click', () => {
    const { selected, click, goTo } = mountBar();
    click(0);
    goTo('#year-1933');
    goTo('#year-1990');
    goTo('#year-1933');
    expect(selected).toEqual(['1933', '1990', '1933']);
  });
});

describe('timeline-year-bar-sync hash and CSS (M14)', () => {
  it('resolves year from hash when matching a pill and returns null otherwise', () => {
    const makePill = (year: string) => ({ dataset: { year } } as unknown as HTMLAnchorElement);
    const bar = {
      el: {} as HTMLElement,
      readout: null,
      list: null,
      pills: [makePill('1933'), makePill('1990'), makePill('2023')],
      pillCenters: [0, 0, 0],
      listWidth: 0,
      maxScroll: 0,
      top: 0,
      stuck: null,
      headerShown: null,
      shift: 0,
      activeIdx: 0,
    };

    expect(syncMod.resolveYearFromHash('#year-1990', bar)).toBe('1990');
    expect(syncMod.resolveYearFromHash('#year-1888', bar)).toBeNull();
    expect(syncMod.resolveYearFromHash('#decade-1990', bar)).toBeNull();
    expect(syncMod.resolveYearFromHash('', bar)).toBeNull();
  });

  it('keeps timeline-yearbar-list positioned relative for accurate offsetLeft measurements', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'src/ui/timeline/timeline.css'), 'utf8');
    const match = css.match(/\.rr-timeline-yearbar-list\s*\{[^}]*\}/);
    expect(match?.[0]).toMatch(/position:\s*relative\s*;/);
  });
});
