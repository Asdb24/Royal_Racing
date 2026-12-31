'use client';

import {
  DEFAULT_DISPLAY_PREFS,
  type ContrastPref,
  type DisplayPrefs,
  type MotionPref,
  type TextSizePref,
} from '@/ui/display-prefs-cookie';
import { createCookieSyncState, prefsEqual } from '@/ui/display-prefs-cookie-io';
import {
  PREF_KEYS,
  VALID_CONTRAST,
  VALID_MOTION,
  VALID_SIZES,
  compareFieldStamp,
  maxStampTsFromRaw,
  parseSyncMessage,
  type FieldStamp,
  type PrefKey,
  type PrefsPatchMessage,
} from '@/ui/display-prefs-sync-codec';

const CHANNEL_NAME = 'rr_display_prefs';
const STORAGE_SYNC_KEY = 'rr_display_prefs_sync';
const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const cookieSync = createCookieSyncState();
let cachedSnapshot: DisplayPrefs = { ...DEFAULT_DISPLAY_PREFS };
let lastNotifiedSnapshot: DisplayPrefs | null = null;
let localSeq = 0;
let latestStampTs = 0;
let localStamps: Partial<Record<PrefKey, FieldStamp>> = {};
let isApplying = false;
let observer: MutationObserver | null = null;
let channel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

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
  if (!prefsEqual(cachedSnapshot, current)) cachedSnapshot = current;
  return cachedSnapshot;
}

function applyPrefsToDocument(prefs: DisplayPrefs): void {
  const root = document.documentElement;
  isApplying = true;
  try {
    if (prefs.size === 'normal') delete root.dataset.size;
    else root.dataset.size = prefs.size;
    if (prefs.contrast === 'high') root.dataset.contrast = 'high';
    else delete root.dataset.contrast;
    if (prefs.motion === 'off') root.dataset.motion = 'off';
    else delete root.dataset.motion;
  } finally {
    // The observer would otherwise report our own change after this returns.
    observer?.takeRecords();
    isApplying = false;
  }
}

function notifyListeners(): void {
  const next = readPrefsFromDom();
  if (!prefsEqual(cachedSnapshot, next)) cachedSnapshot = next;
  if (lastNotifiedSnapshot && prefsEqual(lastNotifiedSnapshot, cachedSnapshot)) return;
  lastNotifiedSnapshot = { ...cachedSnapshot };
  for (const listener of listeners) listener();
}

function syncFromCookie(): void {
  const fromCookie = cookieSync.readChangedCookie();
  if (!fromCookie) return;
  applyPrefsToDocument(fromCookie);
  notifyListeners();
}

function ensureChannel(): BroadcastChannel | null {
  if (channel) return channel;
  try {
    if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel(CHANNEL_NAME);
  } catch {
    channel = null;
  }
  return channel;
}

function postBroadcast(message: PrefsPatchMessage): void {
  if (listeners.size > 0) {
    try {
      ensureChannel()?.postMessage(message);
    } catch {
      // BroadcastChannel may be unavailable
    }
    return;
  }
  if (typeof BroadcastChannel === 'undefined') return;
  let temp: BroadcastChannel | null = null;
  try {
    temp = new BroadcastChannel(CHANNEL_NAME);
    temp.postMessage(message);
  } catch {
    // BroadcastChannel may be unavailable
  } finally {
    try {
      temp?.close();
    } catch {
      // ignore close failures
    }
  }
}

function applyIncomingMessage(data: unknown): void {
  const parsed = parseSyncMessage(data);
  if (!parsed) return;
  if (parsed.kind === 'snapshot') {
    applyPrefsToDocument(parsed.prefs);
    notifyListeners();
    return;
  }
  const next: DisplayPrefs = { ...readPrefsFromDom() };
  const nextStamps: Partial<Record<PrefKey, FieldStamp>> = { ...localStamps };
  let appliedAny = false;
  let rejectedOlder = false;

  for (const key of PREF_KEYS) {
    const stamp = parsed.message.stamps[key];
    if (!stamp || !Object.hasOwn(parsed.message.patch, key)) continue;
    latestStampTs = Math.max(latestStampTs, stamp.ts);
    const order = compareFieldStamp(stamp, nextStamps[key]);
    if (order < 0) rejectedOlder = true;
    // Every change arrives twice, by channel and by storage: the second copy says nothing new.
    if (order <= 0) continue;
    if (key === 'size' && parsed.message.patch.size !== undefined) next.size = parsed.message.patch.size;
    if (key === 'contrast' && parsed.message.patch.contrast !== undefined) next.contrast = parsed.message.patch.contrast;
    if (key === 'motion' && parsed.message.patch.motion !== undefined) next.motion = parsed.message.patch.motion;
    nextStamps[key] = stamp;
    appliedAny = true;
  }
  if (!appliedAny) {
    // The losing tab may still have written the shared cookie last: put our value back.
    if (rejectedOlder) cookieSync.reconcileAfterMerge(readPrefsFromDom());
    return;
  }
  localStamps = nextStamps;
  applyPrefsToDocument(next);
  cookieSync.reconcileAfterMerge(next);
  notifyListeners();
}

function handleStorageSync(event: StorageEvent): void {
  if (event.key !== STORAGE_SYNC_KEY || !event.newValue) return;
  try {
    applyIncomingMessage(JSON.parse(event.newValue));
  } catch {
    // Ignore malformed storage sync payloads
  }
}

function handleVisibilityChange(): void {
  if (document.visibilityState === 'visible') syncFromCookie();
}

function seedLatestStampTsFromStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    latestStampTs = Math.max(latestStampTs, maxStampTsFromRaw(localStorage.getItem(STORAGE_SYNC_KEY)));
  } catch {
    // localStorage may be blocked in restricted browser contexts
  }
}

function startExternalSync(): void {
  seedLatestStampTsFromStorage();
  cookieSync.init();
  lastNotifiedSnapshot = { ...getDisplayPrefsSnapshot() };
  observer = new MutationObserver(() => {
    if (!isApplying) notifyListeners();
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-size', 'data-contrast', 'data-motion'],
  });
  window.addEventListener('pageshow', syncFromCookie);
  window.addEventListener('focus', syncFromCookie);
  window.addEventListener('storage', handleStorageSync);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  const ch = ensureChannel();
  if (ch) ch.onmessage = (event: MessageEvent<unknown>) => applyIncomingMessage(event.data);
}

function stopExternalSync(): void {
  observer?.disconnect();
  observer = null;
  lastNotifiedSnapshot = null;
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

function commitPatch(patch: Partial<DisplayPrefs>, next: DisplayPrefs): void {
  seedLatestStampTsFromStorage();
  // Never earlier than a change already seen, even when the computer's clock moves back.
  latestStampTs = Math.max(Date.now(), latestStampTs + 1);
  localSeq += 1;
  const stamp: FieldStamp = { ts: latestStampTs, seq: localSeq, tab: TAB_ID };
  const stamps: Partial<Record<PrefKey, FieldStamp>> = {};
  for (const key of PREF_KEYS) {
    if (Object.hasOwn(patch, key)) {
      stamps[key] = stamp;
      localStamps[key] = stamp;
    }
  }
  const message: PrefsPatchMessage = { v: 2, patch, stamps, nonce: localSeq };
  applyPrefsToDocument(next);
  cookieSync.persist(next);
  try {
    localStorage.setItem(STORAGE_SYNC_KEY, JSON.stringify(message));
  } catch {
    // localStorage may be blocked in restricted browser contexts
  }
  postBroadcast(message);
  notifyListeners();
}

export function setDisplayPrefs(next: DisplayPrefs): void {
  commitPatch({ ...next }, next);
}

export function updateDisplayPrefs(patch: Partial<DisplayPrefs>): DisplayPrefs {
  const next: DisplayPrefs = { ...readPrefsFromDom(), ...patch };
  commitPatch({ ...patch }, next);
  return next;
}

export function subscribeDisplayPrefs(listener: () => void): () => void {
  if (listeners.size === 0) startExternalSync();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopExternalSync();
  };
}
