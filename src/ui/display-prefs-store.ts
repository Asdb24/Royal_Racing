'use client';

import {
  DEFAULT_DISPLAY_PREFS,
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
  serializeDisplayPrefsCookie,
  type ContrastPref,
  type DisplayPrefs,
  type MotionPref,
  type TextSizePref,
} from '@/ui/display-prefs-cookie';

const CHANNEL_NAME = 'rr_display_prefs';
const STORAGE_SYNC_KEY = 'rr_display_prefs_sync';
const VALID_SIZES = new Set<TextSizePref>(['normal', 'large', 'largest']);
const VALID_CONTRAST = new Set<ContrastPref>(['default', 'high']);
const VALID_MOTION = new Set<MotionPref>(['default', 'off']);

let cachedSnapshot: DisplayPrefs = { ...DEFAULT_DISPLAY_PREFS };
let observer: MutationObserver | null = null;
let channel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

function prefsEqual(a: DisplayPrefs, b: DisplayPrefs): boolean {
  return a.size === b.size && a.contrast === b.contrast && a.motion === b.motion;
}

function readPrefsFromDom(): DisplayPrefs {
  const { size, contrast, motion } = document.documentElement.dataset;
  return {
    size: VALID_SIZES.has(size as TextSizePref) ? (size as TextSizePref) : 'normal',
    contrast: VALID_CONTRAST.has(contrast as ContrastPref) ? (contrast as ContrastPref) : 'default',
    motion: VALID_MOTION.has(motion as MotionPref) ? (motion as MotionPref) : 'default',
  };
}

export function getDisplayPrefsSnapshot(): DisplayPrefs {
  if (typeof document === 'undefined') return DEFAULT_DISPLAY_PREFS;
  const current = readPrefsFromDom();
  if (!prefsEqual(cachedSnapshot, current)) {
    cachedSnapshot = current;
  }
  return cachedSnapshot;
}

function applyPrefsToDocument(prefs: DisplayPrefs): void {
  const root = document.documentElement;
  if (prefs.size === 'normal') delete root.dataset.size;
  else root.dataset.size = prefs.size;

  if (prefs.contrast === 'high') root.dataset.contrast = 'high';
  else delete root.dataset.contrast;

  if (prefs.motion === 'off') root.dataset.motion = 'off';
  else delete root.dataset.motion;
}

function persistPrefsCookie(prefs: DisplayPrefs): void {
  try {
    const value = serializeDisplayPrefsCookie(prefs);
    const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${DISPLAY_PREFS_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secureFlag}`;
  } catch {
    // document.cookie may be blocked in restricted browser contexts
  }
}

function readPrefsFromCookie(): DisplayPrefs | null {
  try {
    const rawCookie = document.cookie;
    if (!rawCookie) return null;
    const prefix = `${DISPLAY_PREFS_COOKIE}=`;
    let latestValue: string | undefined;
    for (const part of rawCookie.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        latestValue = trimmed.slice(prefix.length);
      }
    }
    return latestValue === undefined ? null : parseDisplayPrefsCookie(latestValue);
  } catch {
    return null;
  }
}

function notifyListeners(): void {
  const next = readPrefsFromDom();
  if (!prefsEqual(cachedSnapshot, next)) {
    cachedSnapshot = next;
  }
  for (const listener of listeners) {
    listener();
  }
}

function syncFromCookie(): void {
  const fromCookie = readPrefsFromCookie();
  if (!fromCookie) return;
  applyPrefsToDocument(fromCookie);
  notifyListeners();
}

function parseChannelMessage(data: unknown): DisplayPrefs | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (
    !VALID_SIZES.has(record.size as TextSizePref) ||
    !VALID_CONTRAST.has(record.contrast as ContrastPref) ||
    !VALID_MOTION.has(record.motion as MotionPref)
  ) {
    return null;
  }
  return {
    size: record.size as TextSizePref,
    contrast: record.contrast as ContrastPref,
    motion: record.motion as MotionPref,
  };
}

function ensureChannel(): BroadcastChannel | null {
  if (channel) return channel;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch {
    channel = null;
  }
  return channel;
}

function handleChannelMessage(event: MessageEvent<unknown>): void {
  const next = parseChannelMessage(event.data);
  if (!next) return;
  applyPrefsToDocument(next);
  notifyListeners();
}

function handleStorageSync(event: StorageEvent): void {
  if (event.key !== STORAGE_SYNC_KEY || !event.newValue) return;
  try {
    const parsed: unknown = JSON.parse(event.newValue);
    const next = parseChannelMessage(parsed);
    if (!next) return;
    applyPrefsToDocument(next);
    notifyListeners();
  } catch {
    // Ignore malformed storage sync payloads
  }
}

function handleVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    syncFromCookie();
  }
}

function startExternalSync(): void {
  observer = new MutationObserver(notifyListeners);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-size', 'data-contrast', 'data-motion'],
  });
  window.addEventListener('pageshow', syncFromCookie);
  window.addEventListener('focus', syncFromCookie);
  window.addEventListener('storage', handleStorageSync);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  const ch = ensureChannel();
  if (ch) {
    ch.onmessage = handleChannelMessage;
  }
}

function stopExternalSync(): void {
  observer?.disconnect();
  observer = null;
  window.removeEventListener('pageshow', syncFromCookie);
  window.removeEventListener('focus', syncFromCookie);
  window.removeEventListener('storage', handleStorageSync);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  try {
    channel?.close();
  } catch {
    // ignore close failures
  }
  channel = null;
}

export function setDisplayPrefs(next: DisplayPrefs): void {
  applyPrefsToDocument(next);
  persistPrefsCookie(next);
  try {
    localStorage.setItem(STORAGE_SYNC_KEY, JSON.stringify(next));
  } catch {
    // localStorage may be blocked in restricted browser contexts
  }
  try {
    ensureChannel()?.postMessage(next);
  } catch {
    // BroadcastChannel may be unavailable
  }
  notifyListeners();
}

export function updateDisplayPrefs(patch: Partial<DisplayPrefs>): DisplayPrefs {
  const next: DisplayPrefs = { ...readPrefsFromDom(), ...patch };
  setDisplayPrefs(next);
  return next;
}

export function subscribeDisplayPrefs(listener: () => void): () => void {
  if (listeners.size === 0) {
    startExternalSync();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopExternalSync();
    }
  };
}
