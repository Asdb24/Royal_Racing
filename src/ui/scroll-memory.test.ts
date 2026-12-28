import { afterEach, describe, expect, it } from 'vitest';
import {
  consumeLocaleSwitchIntent,
  markLocaleSwitchIntent,
  readPathScroll,
  resetNavigationMemoryForTests,
  savePathScroll,
} from '@/ui/scroll-memory';
import { LOCALE_SCROLL_KEY, LOCALE_SWITCH_FLAG, SCROLL_MAP_KEY } from '@/ui/storage-keys';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function installWindow(sessionStorageImpl: () => Storage): void {
  const win = {};
  Object.defineProperty(win, 'sessionStorage', {
    configurable: true,
    get: sessionStorageImpl,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: win,
  });
}

afterEach(() => {
  resetNavigationMemoryForTests();
  Reflect.deleteProperty(globalThis, 'window');
});

describe('scroll-memory', () => {
  it('falls back to in-memory map capped at 50 when sessionStorage throws SecurityError', () => {
    installWindow(() => {
      throw new Error('SecurityError: blocked');
    });

    for (let i = 1; i <= 55; i += 1) {
      savePathScroll(`/glossary?p=${i}`, i * 10);
    }

    expect(readPathScroll('/glossary?p=1')).toBeNull();
    expect(readPathScroll('/glossary?p=5')).toBeNull();
    expect(readPathScroll('/glossary?p=6')).toBe(60);
    expect(readPathScroll('/glossary?p=55')).toBe(550);
  });

  it('recovers when rr_scroll_map is corrupted with null, number, or array', () => {
    const storage = createMemoryStorage();
    installWindow(() => storage);

    for (const badValue of ['null', '123', '[]']) {
      storage.setItem(SCROLL_MAP_KEY, badValue);
      savePathScroll('/glossary', 450);
      expect(readPathScroll('/glossary')).toBe(450);
      const parsed = JSON.parse(storage.getItem(SCROLL_MAP_KEY) ?? '') as Record<string, number>;
      expect(parsed['/glossary']).toBe(450);
    }
  });

  it('matches target-bound locale switch intent even when sessionStorage is blocked', () => {
    installWindow(() => {
      throw new Error('SecurityError: blocked');
    });

    markLocaleSwitchIntent('/ja/glossary', 500, 0.5);
    expect(consumeLocaleSwitchIntent('/ja/glossary')).toEqual({
      targetPath: '/ja/glossary',
      scrollY: 500,
      ratio: 0.5,
    });
    expect(consumeLocaleSwitchIntent('/ja/glossary')).toBeNull();
  });

  it('clears and ignores locale switch intent when destination path does not match', () => {
    const storage = createMemoryStorage();
    installWindow(() => storage);

    markLocaleSwitchIntent('/ja/glossary', 500, 0.5);
    expect(consumeLocaleSwitchIntent('/help')).toBeNull();
    expect(storage.getItem(LOCALE_SWITCH_FLAG)).toBeNull();
    expect(storage.getItem(LOCALE_SCROLL_KEY)).toBeNull();
  });

  it('ignores legacy rr_locale_switch=1 and corrupted rr_locale_scroll values', () => {
    const storage = createMemoryStorage();
    installWindow(() => storage);

    storage.setItem(LOCALE_SWITCH_FLAG, '1');
    storage.setItem(LOCALE_SCROLL_KEY, '123');
    expect(consumeLocaleSwitchIntent('/help')).toBeNull();
    expect(storage.getItem(LOCALE_SWITCH_FLAG)).toBeNull();
    expect(storage.getItem(LOCALE_SCROLL_KEY)).toBeNull();
  });
});
