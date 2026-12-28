import { LOCALE_SCROLL_KEY, SCROLL_MAP_KEY } from '@/ui/storage-keys';

const MAX_ENTRIES = 50;

export interface SavedLocaleScroll {
  scrollY?: number;
  ratio?: number;
}

export function savePathScroll(key: string, scrollY: number): void {
  try {
    const raw = window.sessionStorage.getItem(SCROLL_MAP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[key] = Math.max(0, Math.round(scrollY));
    const keys = Object.keys(map);
    if (keys.length > MAX_ENTRIES) {
      for (const stale of keys.slice(0, keys.length - MAX_ENTRIES)) {
        delete map[stale];
      }
    }
    window.sessionStorage.setItem(SCROLL_MAP_KEY, JSON.stringify(map));
  } catch {
    // sessionStorage may be unavailable
  }
}

export function readPathScroll(key: string): number | null {
  try {
    const raw = window.sessionStorage.getItem(SCROLL_MAP_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, unknown>;
    const value = map[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function readAndClearLocaleScroll(): SavedLocaleScroll | null {
  try {
    const raw = window.sessionStorage.getItem(LOCALE_SCROLL_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(LOCALE_SCROLL_KEY);
    const parsed = JSON.parse(raw) as SavedLocaleScroll;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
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
