import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class MockBroadcastChannel {
  static instances: MockBroadcastChannel[] = [];
  readonly name: string;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  posted: unknown[] = [];

  constructor(name: string) {
    this.name = name;
    MockBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown): void {
    this.posted.push(data);
    for (const peer of MockBroadcastChannel.instances) {
      if (peer !== this && peer.name === this.name) {
        peer.onmessage?.({ data } as MessageEvent<unknown>);
      }
    }
  }

  close(): void {
    // no-op
  }
}

const dataset: Record<string, string | undefined> = {};
const storageMap = new Map<string, string>();
const windowListeners = new Map<string, Set<EventListener>>();
const docListeners = new Map<string, Set<EventListener>>();

function setupDomMocks() {
  vi.resetModules();
  MockBroadcastChannel.instances = [];
  for (const key of Object.keys(dataset)) delete dataset[key];
  storageMap.clear();
  windowListeners.clear();
  docListeners.clear();

  vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
  vi.stubGlobal('MutationObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => { storageMap.set(k, v); },
    removeItem: (k: string) => { storageMap.delete(k); },
  });
  vi.stubGlobal('document', {
    documentElement: {
      dataset: new Proxy(dataset, {
        deleteProperty(target, prop: string) {
          delete target[prop];
          return true;
        },
      }),
    },
    cookie: '',
    visibilityState: 'visible',
    addEventListener: (type: string, fn: EventListener) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      docListeners.get(type)?.delete(fn);
    },
  });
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

describe('display-prefs-store cross-tab sync (H8)', () => {
  beforeEach(setupDomMocks);
  afterEach(() => vi.unstubAllGlobals());

  it('posts BroadcastChannel lazily and mirrors to localStorage for storage-event sync', async () => {
    const store = await import('./display-prefs-store');
    store.updateDisplayPrefs({ motion: 'off' });

    expect(MockBroadcastChannel.instances.length).toBeGreaterThanOrEqual(1);
    expect(MockBroadcastChannel.instances[0]?.posted.at(-1)).toEqual({
      size: 'normal',
      contrast: 'default',
      motion: 'off',
    });
    expect(storageMap.get('rr_display_prefs_sync')).toBeTruthy();

    const notified = vi.fn();
    const unsub = store.subscribeDisplayPrefs(notified);
    const payload = JSON.stringify({ size: 'large', contrast: 'high', motion: 'off' });
    for (const listener of windowListeners.get('storage') ?? []) {
      listener({ key: 'rr_display_prefs_sync', newValue: payload } as unknown as Event);
    }

    expect(dataset).toEqual({ size: 'large', contrast: 'high', motion: 'off' });
    expect(notified).toHaveBeenCalled();
    unsub();
  });
});
