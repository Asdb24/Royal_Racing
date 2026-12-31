import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class MockBroadcastChannel {
  static instances: MockBroadcastChannel[] = [];
  static deferDelivery = false;
  static pendingDeliveries: Array<() => void> = [];
  readonly name: string;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  posted: unknown[] = [];
  closed = false;

  constructor(name: string) {
    this.name = name;
    MockBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown): void {
    this.posted.push(data);
    for (const peer of MockBroadcastChannel.instances) {
      if (peer !== this && peer.name === this.name && !peer.closed) {
        const deliver = () => {
          if (!peer.closed) peer.onmessage?.({ data } as MessageEvent<unknown>);
        };
        if (MockBroadcastChannel.deferDelivery) {
          MockBroadcastChannel.pendingDeliveries.push(deliver);
        } else {
          deliver();
        }
      }
    }
  }

  static flush(): void {
    const batch = MockBroadcastChannel.pendingDeliveries.splice(0);
    for (const fn of batch) fn();
  }

  close(): void {
    this.closed = true;
  }
}

let mutationCallback: (() => void) | null = null;
let mutationQueued = false;
const dataset: Record<string, string | undefined> = {};
const storageMap = new Map<string, string>();
const windowListeners = new Map<string, Set<EventListener>>();
const docListeners = new Map<string, Set<EventListener>>();
let cookieValue = '';
let blockCookieWrites = false;

function createDomEnv(targetDataset: Record<string, string | undefined>) {
  return {
    documentElement: {
      dataset: new Proxy(targetDataset, {
        set(target, prop: string, val: string) {
          target[prop] = val;
          mutationCallback?.();
          return true;
        },
        deleteProperty(target, prop: string) {
          delete target[prop];
          mutationCallback?.();
          return true;
        },
      }),
    },
    get cookie() {
      return cookieValue;
    },
    set cookie(next: string) {
      if (blockCookieWrites) return;
      cookieValue = next.split(';', 1)[0] ?? '';
    },
    visibilityState: 'visible',
    addEventListener: (type: string, fn: EventListener) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      docListeners.get(type)?.delete(fn);
    },
  };
}

function setupDomMocks() {
  vi.resetModules();
  MockBroadcastChannel.instances = [];
  MockBroadcastChannel.deferDelivery = false;
  MockBroadcastChannel.pendingDeliveries = [];
  mutationCallback = null;
  cookieValue = '';
  blockCookieWrites = false;
  for (const key of Object.keys(dataset)) delete dataset[key];
  storageMap.clear();
  windowListeners.clear();
  docListeners.clear();

  vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
  vi.stubGlobal('MutationObserver', class {
    constructor(cb: () => void) {
      mutationCallback = () => {
        if (mutationQueued) return;
        mutationQueued = true;
        queueMicrotask(() => {
          if (!mutationQueued) return;
          mutationQueued = false;
          cb();
        });
      };
    }
    observe() {}
    disconnect() {
      mutationCallback = null;
    }
    // Like the browser: reports in a microtask unless the records are taken first.
    takeRecords() {
      mutationQueued = false;
      return [];
    }
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
    removeItem: (k: string) => { storageMap.delete(k); },
  });
  vi.stubGlobal('document', createDomEnv(dataset));
  vi.stubGlobal('window', {
    location: { protocol: 'http:' },
    addEventListener: (type: string, fn: EventListener) => {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      windowListeners.get(type)?.delete(fn);
    },
  });
}

describe('display-prefs-store atomic merge (H8)', () => {
  beforeEach(setupDomMocks);
  afterEach(() => vi.unstubAllGlobals());

  it('merges synchronous back-to-back updateDisplayPrefs patches atomically', async () => {
    const store = await import('./display-prefs-store');
    expect('applyPrefsToDocument' in store).toBe(false);

    store.updateDisplayPrefs({ motion: 'off' });
    store.updateDisplayPrefs({ contrast: 'high' });
    const latest = store.updateDisplayPrefs({ size: 'largest' });

    expect(latest).toEqual({ size: 'largest', contrast: 'high', motion: 'off' });
    expect(dataset).toEqual({ size: 'largest', contrast: 'high', motion: 'off' });
  });
});

describe('display-prefs-store cross-tab sync (H8 / C10 / C16 / C18)', () => {
  beforeEach(setupDomMocks);
  afterEach(() => vi.unstubAllGlobals());

  it('closes temporary BroadcastChannel when 0 subscribers and uses distinct storage nonces (C16)', async () => {
    const store = await import('./display-prefs-store');
    store.updateDisplayPrefs({ motion: 'off' });
    const firstPayload = storageMap.get('rr_display_prefs_sync');
    expect(MockBroadcastChannel.instances.length).toBeGreaterThanOrEqual(1);
    expect(MockBroadcastChannel.instances[0]?.closed).toBe(true);
    expect(MockBroadcastChannel.instances[0]?.posted.at(-1)).toMatchObject({
      v: 2,
      patch: { motion: 'off' },
    });

    store.updateDisplayPrefs({ motion: 'off' });
    const secondPayload = storageMap.get('rr_display_prefs_sync');
    expect(secondPayload).toBeTruthy();
    expect(secondPayload).not.toBe(firstPayload);
  });

  it('accepts legacy full-snapshot storage events and notifies raw subscriber once per change (C18)', async () => {
    const store = await import('./display-prefs-store');
    const notified = vi.fn();
    const unsub = store.subscribeDisplayPrefs(notified);

    store.updateDisplayPrefs({ motion: 'off' });
    expect(notified).toHaveBeenCalledTimes(1);

    notified.mockClear();
    const payload = JSON.stringify({ size: 'large', contrast: 'high', motion: 'off' });
    for (const listener of windowListeners.get('storage') ?? []) {
      listener({ key: 'rr_display_prefs_sync', newValue: payload } as unknown as Event);
    }

    expect(dataset).toEqual({ size: 'large', contrast: 'high', motion: 'off' });
    expect(notified).toHaveBeenCalledTimes(1);
    unsub();
  });
});

describe('display-prefs-store concurrent tabs and blocked cookies (C10 / C11)', () => {
  beforeEach(setupDomMocks);
  afterEach(() => vi.unstubAllGlobals());

  it('preserves both fields when two tabs edit different preferences concurrently (C10)', async () => {
    MockBroadcastChannel.deferDelivery = true;
    const dsA: Record<string, string | undefined> = {};
    const dsB: Record<string, string | undefined> = {};

    vi.stubGlobal('document', createDomEnv(dsA));
    const storeA = await import('./display-prefs-store');
    const unsubA = storeA.subscribeDisplayPrefs(() => {});

    vi.resetModules();
    vi.stubGlobal('document', createDomEnv(dsB));
    const storeB = await import('./display-prefs-store');
    const unsubB = storeB.subscribeDisplayPrefs(() => {});

    vi.stubGlobal('document', createDomEnv(dsA));
    storeA.updateDisplayPrefs({ size: 'large' });
    vi.stubGlobal('document', createDomEnv(dsB));
    storeB.updateDisplayPrefs({ contrast: 'high' });

    // Deliver A's message to B, then B's message to A
    const [deliverToB, deliverToA] = MockBroadcastChannel.pendingDeliveries.splice(0);
    vi.stubGlobal('document', createDomEnv(dsB));
    deliverToB?.();
    vi.stubGlobal('document', createDomEnv(dsA));
    deliverToA?.();

    expect(dsA).toEqual({ size: 'large', contrast: 'high' });
    expect(dsB).toEqual({ size: 'large', contrast: 'high' });
    expect(decodeURIComponent(cookieValue)).toContain('size=large');
    expect(decodeURIComponent(cookieValue)).toContain('contrast=high');
    // Refocusing Tab A after merge must NOT revert size back to normal
    vi.stubGlobal('document', createDomEnv(dsA));
    for (const fn of windowListeners.get('focus') ?? []) fn({} as Event);
    expect(dsA).toEqual({ size: 'large', contrast: 'high' });
    unsubA();
    unsubB();
  });

  it('does not revert newer in-memory state on focus when cookie writes are blocked (C11)', async () => {
    cookieValue = 'rr_prefs=size%3Dnormal%26contrast%3Ddefault%26motion%3Ddefault';
    blockCookieWrites = true;
    const store = await import('./display-prefs-store');
    const unsub = store.subscribeDisplayPrefs(() => {});

    store.updateDisplayPrefs({ contrast: 'high' });
    expect(dataset.contrast).toBe('high');

    for (const fn of windowListeners.get('focus') ?? []) fn({} as Event);
    for (const fn of windowListeners.get('pageshow') ?? []) fn({} as Event);
    for (const fn of docListeners.get('visibilitychange') ?? []) fn({} as Event);

    expect(dataset.contrast).toBe('high');
    unsub();
  });
});

function receive(message: unknown): void {
  for (const listener of windowListeners.get('storage') ?? []) {
    listener({ key: 'rr_display_prefs_sync', newValue: JSON.stringify(message) } as unknown as Event);
  }
}

const motionFrom = (ts: number, tab: string) => ({
  v: 2,
  patch: { motion: 'off' },
  stamps: { motion: { ts, seq: 1, tab } },
  nonce: 1,
});

describe('display-prefs-store ordering between tabs (UI-1 / UI-5 / UI-6)', () => {
  beforeEach(setupDomMocks);
  afterEach(() => vi.unstubAllGlobals());

  it('stamps a new change after one it has seen, even when the clock moved back (UI-1)', async () => {
    const store = await import('./display-prefs-store');
    const unsub = store.subscribeDisplayPrefs(() => {});
    const ahead = Date.now() + 3_600_000;
    receive(motionFrom(ahead, 'other'));
    expect(dataset.motion).toBe('off');

    store.updateDisplayPrefs({ motion: 'default' });
    const sent = JSON.parse(storageMap.get('rr_display_prefs_sync')!) as { stamps: { motion: { ts: number } } };
    expect(sent.stamps.motion.ts).toBeGreaterThan(ahead);
    unsub();
  });

  it('puts the winning value back when the losing tab wrote the cookie last (UI-5)', async () => {
    const store = await import('./display-prefs-store');
    const unsub = store.subscribeDisplayPrefs(() => {});
    store.updateDisplayPrefs({ motion: 'default' });

    cookieValue = `rr_prefs=${encodeURIComponent('size=normal&contrast=default&motion=off')}`;
    receive(motionFrom(1, 'other'));
    expect(decodeURIComponent(cookieValue)).toContain('motion=default');
    for (const fn of windowListeners.get('focus') ?? []) fn({} as Event);
    expect(dataset.motion).toBeUndefined();
    unsub();
  });

  it('reports a change once although the observer runs later (UI-6)', async () => {
    const store = await import('./display-prefs-store');
    const notified = vi.fn();
    const unsub = store.subscribeDisplayPrefs(notified);
    store.updateDisplayPrefs({ motion: 'off' });
    expect(mutationQueued).toBe(false);
    await Promise.resolve();
    expect(notified).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('leaves the cookie alone when the second copy of a change arrives late', async () => {
    const store = await import('./display-prefs-store');
    const unsub = store.subscribeDisplayPrefs(() => {});
    const change = motionFrom(100, 'other');
    receive(change);
    const newer = `rr_prefs=${encodeURIComponent('size=normal&contrast=high&motion=off')}`;
    cookieValue = newer;
    receive(change);
    expect(cookieValue).toBe(newer);
    unsub();
  });
});

describe('display-prefs-store storage seed (C-3)', () => {
  beforeEach(setupDomMocks);
  afterEach(() => vi.unstubAllGlobals());

  it('seeds latestStampTs from localStorage so a fresh module writes after a stored future stamp', async () => {
    const futureTs = Date.now() + 60_000;
    storageMap.set('rr_display_prefs_sync', JSON.stringify(motionFrom(futureTs, 'previous-session')));

    const storeNoSub = await import('./display-prefs-store');
    storeNoSub.updateDisplayPrefs({ contrast: 'high' });
    const writtenNoSub = JSON.parse(storageMap.get('rr_display_prefs_sync')!) as {
      stamps: { contrast: { ts: number } };
    };
    expect(writtenNoSub.stamps.contrast.ts).toBeGreaterThan(futureTs);

    setupDomMocks();
    const futureTsSub = Date.now() + 120_000;
    storageMap.set('rr_display_prefs_sync', JSON.stringify(motionFrom(futureTsSub, 'previous-session')));

    const storeWithSub = await import('./display-prefs-store');
    const unsub = storeWithSub.subscribeDisplayPrefs(() => {});
    storeWithSub.updateDisplayPrefs({ size: 'large' });
    const writtenWithSub = JSON.parse(storageMap.get('rr_display_prefs_sync')!) as {
      stamps: { size: { ts: number } };
    };
    expect(writtenWithSub.stamps.size.ts).toBeGreaterThan(futureTsSub);
    unsub();
  });
});
