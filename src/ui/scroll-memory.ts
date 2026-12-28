import { LOCALE_SCROLL_KEY, LOCALE_SWITCH_FLAG, SCROLL_MAP_KEY } from '@/ui/storage-keys';

const MAX_ENTRIES = 50;

export interface SavedLocaleScroll {
  scrollY?: number;
  ratio?: number;
}

export interface LocaleSwitchIntent {
  targetPath: string;
  scrollY: number;
  ratio: number;
}

const memoryScrollMap = new Map<string, number>();
let memoryLocaleIntent: LocaleSwitchIntent | null = null;
let lastCommittedRoute: string | null = null;
let pendingHistoryNav = false;
let historyListenerInstalled = false;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function setMemoryScroll(key: string, value: number): void {
  if (memoryScrollMap.has(key)) memoryScrollMap.delete(key);
  memoryScrollMap.set(key, value);
  while (memoryScrollMap.size > MAX_ENTRIES) {
    const oldest = memoryScrollMap.keys().next().value;
    if (oldest === undefined) break;
    memoryScrollMap.delete(oldest);
  }
}

function readStorageScrollMap(storage: Storage): Record<string, number> {
  try {
    const raw = storage.getItem(SCROLL_MAP_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return {};
    const clean: Record<string, number> = {};
    for (const [entryKey, entryValue] of Object.entries(parsed)) {
      if (typeof entryValue === 'number' && Number.isFinite(entryValue)) {
        clean[entryKey] = entryValue;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function savePathScroll(key: string, scrollY: number): void {
  const value = Math.max(0, Math.round(scrollY));
  setMemoryScroll(key, value);

  const storage = getStorage();
  if (!storage) return;
  try {
    const map = readStorageScrollMap(storage);
    delete map[key];
    map[key] = value;
    const keys = Object.keys(map);
    if (keys.length > MAX_ENTRIES) {
      for (const stale of keys.slice(0, keys.length - MAX_ENTRIES)) {
        delete map[stale];
      }
    }
    storage.setItem(SCROLL_MAP_KEY, JSON.stringify(map));
  } catch {
    // sessionStorage may be full or unavailable; memory fallback already saved
  }
}

export function readPathScroll(key: string): number | null {
  const storage = getStorage();
  if (storage) {
    const map = readStorageScrollMap(storage);
    const value = map[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return memoryScrollMap.get(key) ?? null;
}

function clearStorageLocaleIntent(storage: Storage | null): void {
  if (!storage) return;
  try {
    storage.removeItem(LOCALE_SWITCH_FLAG);
    storage.removeItem(LOCALE_SCROLL_KEY);
  } catch {
    // sessionStorage may be unavailable
  }
}

export function markLocaleSwitchIntent(targetPath: string, scrollY: number, ratio: number): void {
  const safeY = Number.isFinite(scrollY) ? Math.max(0, scrollY) : 0;
  const safeRatio = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const intent: LocaleSwitchIntent = { targetPath, scrollY: safeY, ratio: safeRatio };
  memoryLocaleIntent = intent;

  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LOCALE_SWITCH_FLAG, targetPath);
    storage.setItem(LOCALE_SCROLL_KEY, JSON.stringify(intent));
  } catch {
    // sessionStorage may be unavailable; memory fallback already saved
  }
}

function readStorageLocaleIntent(storage: Storage | null): LocaleSwitchIntent | null {
  if (!storage) return null;
  try {
    const flag = storage.getItem(LOCALE_SWITCH_FLAG);
    const raw = storage.getItem(LOCALE_SCROLL_KEY);
    if (!flag || flag === '1' || !raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;
    if (parsed.targetPath !== flag) return null;
    const scrollY = typeof parsed.scrollY === 'number' && Number.isFinite(parsed.scrollY) ? parsed.scrollY : 0;
    const ratio = typeof parsed.ratio === 'number' && Number.isFinite(parsed.ratio) ? parsed.ratio : 0;
    return { targetPath: flag, scrollY, ratio };
  } catch {
    return null;
  }
}

export function consumeLocaleSwitchIntent(currentPath: string): LocaleSwitchIntent | null {
  const storage = getStorage();
  const candidate = memoryLocaleIntent ?? readStorageLocaleIntent(storage);
  memoryLocaleIntent = null;
  clearStorageLocaleIntent(storage);
  if (!candidate || candidate.targetPath !== currentPath) return null;
  return candidate;
}

export function computeLocaleScrollTop(saved: SavedLocaleScroll | null): number {
  if (!saved) return 0;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  if (typeof saved.ratio === 'number' && Number.isFinite(saved.ratio) && maxScroll > 0) {
    return Math.round(Math.min(1, Math.max(0, saved.ratio)) * maxScroll);
  }
  if (typeof saved.scrollY === 'number' && Number.isFinite(saved.scrollY)) {
    return Math.min(maxScroll, Math.max(0, saved.scrollY));
  }
  return 0;
}

export function getLastCommittedRoute(): string | null {
  return lastCommittedRoute;
}

export function setLastCommittedRoute(route: string): void {
  lastCommittedRoute = route;
}

export function ensureHistoryNavigationListener(): void {
  if (historyListenerInstalled || typeof window === 'undefined') return;
  if (typeof window.addEventListener !== 'function') return;
  historyListenerInstalled = true;
  window.addEventListener(
    'popstate',
    () => {
      pendingHistoryNav = true;
    },
    true,
  );
}

export function consumeHistoryNavigation(): boolean {
  const value = pendingHistoryNav;
  pendingHistoryNav = false;
  return value;
}

export function resetNavigationMemoryForTests(): void {
  memoryScrollMap.clear();
  memoryLocaleIntent = null;
  lastCommittedRoute = null;
  pendingHistoryNav = false;
  historyListenerInstalled = false;
}

let pageScrollPending = false;

/** Moves the page on the site's behalf, so scroll listeners can tell it from the reader scrolling. */
export function scrollPageTo(top: number): void {
  if (Math.abs(window.scrollY - top) <= 1) return;
  pageScrollPending = true;
  window.scrollTo({ top, behavior: 'instant' });
}

export function consumePageScroll(): boolean {
  const pending = pageScrollPending;
  pageScrollPending = false;
  return pending;
}
