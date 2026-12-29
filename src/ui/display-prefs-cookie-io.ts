'use client';

import {
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
  serializeDisplayPrefsCookie,
  type DisplayPrefs,
} from '@/ui/display-prefs-cookie';

export function prefsEqual(a: DisplayPrefs, b: DisplayPrefs): boolean {
  return a.size === b.size && a.contrast === b.contrast && a.motion === b.motion;
}

export function readRawPrefsCookie(): string | null {
  try {
    const rawCookie = document.cookie;
    if (!rawCookie) return null;
    const prefix = `${DISPLAY_PREFS_COOKIE}=`;
    let latestValue: string | undefined;
    for (const part of rawCookie.split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) latestValue = trimmed.slice(prefix.length);
    }
    return latestValue ?? null;
  } catch {
    return null;
  }
}

export function createCookieSyncState() {
  let lastObservedCookie: string | null = null;
  let cookieWriteBlocked = false;

  const init = () => {
    lastObservedCookie = readRawPrefsCookie();
  };

  const persist = (prefs: DisplayPrefs) => {
    try {
      const encoded = encodeURIComponent(serializeDisplayPrefsCookie(prefs));
      const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${DISPLAY_PREFS_COOKIE}=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax${secureFlag}`;
      const readBack = readRawPrefsCookie();
      lastObservedCookie = readBack;
      cookieWriteBlocked = readBack !== encoded;
    } catch {
      cookieWriteBlocked = true;
    }
  };

  const reconcileAfterMerge = (merged: DisplayPrefs) => {
    if (cookieWriteBlocked) return;
    const rawCookie = readRawPrefsCookie();
    const cookiePrefs = rawCookie ? parseDisplayPrefsCookie(rawCookie) : null;
    if (!cookiePrefs || !prefsEqual(cookiePrefs, merged)) {
      persist(merged);
    } else {
      lastObservedCookie = rawCookie;
    }
  };

  const readChangedCookie = (): DisplayPrefs | null => {
    const raw = readRawPrefsCookie();
    if (!raw) return null;
    if (cookieWriteBlocked && raw === lastObservedCookie) return null;
    if (lastObservedCookie !== null && raw === lastObservedCookie) return null;
    lastObservedCookie = raw;
    return parseDisplayPrefsCookie(raw);
  };

  return { init, persist, reconcileAfterMerge, readChangedCookie };
}
