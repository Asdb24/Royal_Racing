import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailabilityPayload, AvailabilitySeatDto } from './use-availability-poll';
import { applyInitialSeatDraft, saveStoredSeatDraft } from './use-seat-draft';
import type { StandSummary } from './types';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, value); }
  removeItem(key: string): void { this.map.delete(key); }
  clear(): void { this.map.clear(); }
}

const STANDS_META: readonly StandSummary[] = [
  {
    code: 'main',
    kind: 'reserved',
    name: 'Main stand',
    description: '100 seats',
    priceMinor: 3000,
    currency: 'JPY',
    covered: true,
    viewLabel: 'Mid-stretch',
    freeCount: 10,
    wheelchairFreeCount: 0,
  },
  {
    code: 'finish',
    kind: 'reserved',
    name: 'Finish stand',
    description: '100 seats',
    priceMinor: 5000,
    currency: 'JPY',
    covered: true,
    viewLabel: 'Finish line',
    freeCount: 10,
    wheelchairFreeCount: 0,
  },
];

function makeSeat(id: number, row: string, number: number, state: AvailabilitySeatDto['state']): AvailabilitySeatDto {
  return { id, row, number, block: 1, type: 'standard', state };
}

function makePayload(standCode: 'main' | 'finish', seats: AvailabilitySeatDto[]): AvailabilityPayload {
  return {
    serverTime: '2027-05-30T00:00:00.000Z',
    salesStatus: 'on_sale',
    stands: [{ standCode, free: 5, wheelchairFree: 0, priceMinor: 5000, currency: 'JPY' }],
    seats,
  };
}

function selection() {
  let ids: number[] = [];
  return {
    set: (next: number[] | ((prev: number[]) => number[])) => { ids = typeof next === 'function' ? next(ids) : next; },
    get: () => ids,
  };
}

describe('applyInitialSeatDraft (C-13)', () => {
  const storage = new MemoryStorage();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('window', {
      location: { search: '', hash: '', href: 'http://localhost/race-days/test' },
      sessionStorage: storage,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['sold', 'held', 'waitlist_held'] as const)(
    'reconciles non-default stored stand draft when a seat is now %s',
    async (takenState) => {
      saveStoredSeatDraft('test', 'finish', [101, 102]);
      const setFilters = vi.fn();
      const setSelectedStand = vi.fn();
      const selected = selection();
      const setErrorMsg = vi.fn();
      const refreshAvailability = vi.fn(async () =>
        makePayload('finish', [
          makeSeat(101, 'A', 1, 'free'),
          makeSeat(102, 'A', 2, takenState),
        ]),
      );

      await applyInitialSeatDraft(
        {
          slug: 'test',
          initialStandCode: 'main',
          initialSeats: [makeSeat(1, 'A', 1, 'free')],
          standsMeta: STANDS_META,
          draftTakenTemplate: 'Unavailable: {seats}.',
          setFilters,
          setSelectedStand,
          setSelectedIds: selected.set,
          setErrorMsg,
          refreshAvailability,
        },
        () => false,
      );

      expect(setSelectedStand).toHaveBeenCalledWith('finish');
      expect(refreshAvailability).toHaveBeenCalledWith('finish');
      expect(selected.get()).toEqual([101]);
      expect(setErrorMsg).toHaveBeenCalledWith('Unavailable: A2.');
    },
  );
});

describe('applyInitialSeatDraft default stand and cancellation (C-13)', () => {
  const storage = new MemoryStorage();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('window', {
      location: { search: '', hash: '', href: 'http://localhost/race-days/test' },
      sessionStorage: storage,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reconciles stored draft on the default initial stand without extra fetch', async () => {
    saveStoredSeatDraft('test', 'main', [1, 2]);
    const setSelectedStand = vi.fn();
    const selected = selection();
    const setErrorMsg = vi.fn();
    const refreshAvailability = vi.fn(async () => null);

    await applyInitialSeatDraft(
      {
        slug: 'test',
        initialStandCode: 'main',
        initialSeats: [makeSeat(1, 'B', 1, 'free'), makeSeat(2, 'B', 2, 'sold')],
        standsMeta: STANDS_META,
        draftTakenTemplate: 'Unavailable: {seats}.',
        setFilters: vi.fn(),
        setSelectedStand,
        setSelectedIds: selected.set,
        setErrorMsg,
        refreshAvailability,
      },
      () => false,
    );

    expect(refreshAvailability).not.toHaveBeenCalled();
    expect(setSelectedStand).not.toHaveBeenCalled();
    expect(selected.get()).toEqual([1]);
    expect(setErrorMsg).toHaveBeenCalledWith('Unavailable: B2.');
  });
});

describe('applyInitialSeatDraft cancellation (C-13)', () => {
  const storage = new MemoryStorage();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('window', {
      location: { search: '', hash: '', href: 'http://localhost/race-days/test' },
      sessionStorage: storage,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips applying fetched seats when cancelled before refresh resolves', async () => {
    saveStoredSeatDraft('test', 'finish', [101, 102]);
    let cancelled = false;
    const setSelectedStand = vi.fn();
    const selected = selection();
    const setErrorMsg = vi.fn();
    const refreshAvailability = vi.fn(async () => {
      cancelled = true;
      return makePayload('finish', [
        makeSeat(101, 'A', 1, 'free'),
        makeSeat(102, 'A', 2, 'sold'),
      ]);
    });

    await applyInitialSeatDraft(
      {
        slug: 'test',
        initialStandCode: 'main',
        initialSeats: [makeSeat(1, 'A', 1, 'free')],
        standsMeta: STANDS_META,
        draftTakenTemplate: 'Unavailable: {seats}.',
        setFilters: vi.fn(),
        setSelectedStand,
        setSelectedIds: selected.set,
        setErrorMsg,
        refreshAvailability,
      },
      () => cancelled,
    );

    expect(setSelectedStand).toHaveBeenCalledWith('finish');
    expect(selected.get()).toEqual([101, 102]);
    expect(setErrorMsg).not.toHaveBeenCalled();
  });
});

describe('applyInitialSeatDraft while the answer is on its way', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      location: { search: '', hash: '', href: 'http://localhost/race-days/test' },
      sessionStorage: new MemoryStorage(),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['keeps the draft when the seats cannot be loaded', null, [101, 102]],
    ['keeps a seat chosen while the answer was on its way', 'answer', [101, 103]],
  ] as const)('%s', async (_name, answer, expected) => {
    saveStoredSeatDraft('test', 'finish', [101, 102]);
    const selected = selection();
    await applyInitialSeatDraft({
      slug: 'test',
      initialStandCode: 'main',
      initialSeats: [],
      standsMeta: STANDS_META,
      draftTakenTemplate: 'Unavailable: {seats}.',
      setFilters: vi.fn(),
      setSelectedStand: vi.fn(),
      setSelectedIds: selected.set,
      setErrorMsg: vi.fn(),
      refreshAvailability: async () => {
        if (!answer) return null;
        selected.set((prev) => [...prev, 103]);
        return makePayload('finish', [makeSeat(101, 'A', 1, 'free'), makeSeat(102, 'A', 2, 'sold'), makeSeat(103, 'A', 3, 'free')]);
      },
    });
    expect(selected.get()).toEqual(expected);
  });
});
