import { describe, expect, it, vi } from 'vitest';
import {
  applyValuesToForm,
  dropMismatchedRegion,
  isCurrentAddress,
  resolveCanonicalRegion,
} from './filter-form-sync';

function makeInput(name: string, value: string, type = 'text') {
  return {
    tagName: 'INPUT',
    name,
    type,
    value,
    checked: false,
  };
}

function makeSelect(name: string, options: string[], value: string) {
  const select = {
    tagName: 'SELECT',
    name,
    value,
    options: options.map((v) => ({ value: v })),
    get selectedIndex() {
      return options.indexOf(this.value);
    },
  };
  return select;
}

describe('filter-form-sync pure helpers (F1 / F2 / F3 / F6 / C1)', () => {
  it('skips dirty and composing fields while syncing all other controls without CSS selectors', () => {
    const qInput = makeInput('q', 'にほ');
    const badNameInput = makeInput('weird"]name', 'old');
    const gradeSelect = makeSelect('grade', ['', 'G1', 'G2'], 'G1');
    const legendCheck = makeInput('legend', '1', 'checkbox');
    legendCheck.checked = true;

    const form = {
      elements: [qInput, badNameInput, gradeSelect, legendCheck],
    } as unknown as HTMLFormElement;

    applyValuesToForm(
      form,
      {
        q: '',
        'weird"]name': 'updated',
        grade: 'G2',
        legend: false,
      },
      {
        dirtyFields: new Set(['q']),
        composingFields: new Set(),
      },
    );

    expect(qInput.value).toBe('にほ');
    expect(badNameInput.value).toBe('updated');
    expect(gradeSelect.value).toBe('G2');
    expect(legendCheck.checked).toBe(false);
  });

  it('preserves composing IME fields even when not marked dirty', () => {
    const qInput = makeInput('q', '東京');
    const form = { elements: [qInput] } as unknown as HTMLFormElement;
    applyValuesToForm(
      form,
      { q: 'derby' },
      { dirtyFields: new Set(), composingFields: new Set(['q']) },
    );
    expect(qInput.value).toBe('東京');
  });

  it('resets select to empty string when synced value is not in options', () => {
    const regionSelect = makeSelect('region', ['', 'Tokyo', 'Hokkaido'], 'Tokyo');
    const form = { elements: [regionSelect] } as unknown as HTMLFormElement;
    applyValuesToForm(
      form,
      { region: 'New York' },
      { dirtyFields: new Set(), composingFields: new Set() },
    );
    expect(regionSelect.value).toBe('');
  });
});

describe('filter-form-sync region resolution (F1 / F2 / C4)', () => {
  it('drops region when country does not contain it (F1 / C4)', () => {
    const regions = [
      { country: 'US', region: 'New York' },
      { country: 'US', region: 'Kentucky' },
      { country: 'JP', region: 'Tokyo' },
      { country: 'JP', region: 'Hokkaido' },
    ] as const;

    expect(dropMismatchedRegion('JP', 'New York', regions)).toBeUndefined();
    expect(dropMismatchedRegion('US', 'New York', regions)).toBe('New York');
    expect(dropMismatchedRegion('US', 'new york', regions)).toBe('New York');
    expect(dropMismatchedRegion(undefined, 'hokkaido', regions)).toBe('Hokkaido');
  });

  it('resolves canonical region casing and drops mismatched country+region without faking empty (F1 / F2)', () => {
    const venues = [
      { country: 'US', region: 'New York' },
      { country: 'JP', region: 'Hokkaido' },
    ] as const;

    expect(resolveCanonicalRegion(venues, 'US', 'new york')).toEqual({
      kind: 'matched',
      region: 'New York',
    });
    expect(resolveCanonicalRegion(venues, 'JP', 'New York')).toEqual({
      kind: 'dropped',
      region: undefined,
    });
    expect(resolveCanonicalRegion(venues, undefined, 'hokkaido')).toEqual({
      kind: 'matched',
      region: 'Hokkaido',
    });
    expect(resolveCanonicalRegion(venues, 'JP', 'Atlantis')).toEqual({
      kind: 'unknown',
      region: undefined,
    });
    expect(resolveCanonicalRegion(venues, 'US', undefined)).toEqual({
      kind: 'none',
      region: undefined,
    });
  });

  it('survives malformed URLs in isCurrentAddress without throwing', () => {
    vi.stubGlobal('window', {
      location: { href: 'https://races.example/season?country=JP', origin: 'https://races.example', pathname: '/season', search: '?country=JP' },
    });
    try {
      expect(isCurrentAddress('http://[::1')).toBe(true);
      expect(isCurrentAddress('https://example.com:99999')).toBe(true);
      expect(isCurrentAddress('https://races.example/season?country=JP')).toBe(true);
      expect(isCurrentAddress('https://races.example/season?country=US')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
