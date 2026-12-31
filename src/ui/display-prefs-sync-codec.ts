import type { ContrastPref, DisplayPrefs, MotionPref, TextSizePref } from '@/ui/display-prefs-cookie';

export type PrefKey = keyof DisplayPrefs;

export const PREF_KEYS: readonly PrefKey[] = ['size', 'contrast', 'motion'];
export const VALID_SIZES = new Set<TextSizePref>(['normal', 'large', 'largest']);
export const VALID_CONTRAST = new Set<ContrastPref>(['default', 'high']);
export const VALID_MOTION = new Set<MotionPref>(['default', 'off']);

export interface FieldStamp {
  ts: number;
  seq: number;
  tab: string;
}

export interface PrefsPatchMessage {
  v: 2;
  patch: Partial<DisplayPrefs>;
  stamps: Partial<Record<PrefKey, FieldStamp>>;
  nonce: number;
}

export type ParsedSyncMessage =
  | { kind: 'patch'; message: PrefsPatchMessage }
  | { kind: 'snapshot'; prefs: DisplayPrefs };

export function compareFieldStamp(a: FieldStamp | undefined, b: FieldStamp | undefined): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.ts !== b.ts) return a.ts - b.ts;
  if (a.seq !== b.seq) return a.seq - b.seq;
  if (a.tab === b.tab) return 0;
  return a.tab < b.tab ? -1 : 1;
}

function isValidFieldValue<K extends PrefKey>(key: K, value: unknown): value is DisplayPrefs[K] {
  if (key === 'size') return VALID_SIZES.has(value as TextSizePref);
  if (key === 'contrast') return VALID_CONTRAST.has(value as ContrastPref);
  return VALID_MOTION.has(value as MotionPref);
}

function parseStamp(raw: unknown): FieldStamp | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.ts !== 'number' ||
    // A bigger number could never be passed again, so no later change would count.
    !Number.isSafeInteger(r.ts) ||
    typeof r.seq !== 'number' ||
    !Number.isFinite(r.seq) ||
    typeof r.tab !== 'string' ||
    r.tab.length === 0
  ) {
    return null;
  }
  return { ts: r.ts, seq: r.seq, tab: r.tab };
}

function parseV2Patch(record: Record<string, unknown>): ParsedSyncMessage | null {
  if (!record.patch || typeof record.patch !== 'object') return null;
  if (!record.stamps || typeof record.stamps !== 'object') return null;
  const rawPatch = record.patch as Record<string, unknown>;
  const rawStamps = record.stamps as Record<string, unknown>;
  const patch: Partial<DisplayPrefs> = {};
  const stamps: Partial<Record<PrefKey, FieldStamp>> = {};
  let hasField = false;

  for (const key of PREF_KEYS) {
    if (!Object.hasOwn(rawPatch, key)) continue;
    const value = rawPatch[key];
    const stamp = parseStamp(rawStamps[key]);
    if (!isValidFieldValue(key, value) || !stamp) return null;
    if (key === 'size') patch.size = value as TextSizePref;
    else if (key === 'contrast') patch.contrast = value as ContrastPref;
    else patch.motion = value as MotionPref;
    stamps[key] = stamp;
    hasField = true;
  }

  if (!hasField) return null;
  const nonce = typeof record.nonce === 'number' && Number.isFinite(record.nonce) ? record.nonce : 0;
  return { kind: 'patch', message: { v: 2, patch, stamps, nonce } };
}

export function parseSyncMessage(data: unknown): ParsedSyncMessage | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (record.v === 2) {
    return parseV2Patch(record);
  }
  if (
    !VALID_SIZES.has(record.size as TextSizePref) ||
    !VALID_CONTRAST.has(record.contrast as ContrastPref) ||
    !VALID_MOTION.has(record.motion as MotionPref)
  ) {
    return null;
  }
  return {
    kind: 'snapshot',
    prefs: {
      size: record.size as TextSizePref,
      contrast: record.contrast as ContrastPref,
      motion: record.motion as MotionPref,
    },
  };
}

export function maxStampTsFromRaw(raw: string | null): number {
  if (!raw) return 0;
  try {
    const parsed = parseSyncMessage(JSON.parse(raw));
    if (!parsed || parsed.kind !== 'patch') return 0;
    let maxTs = 0;
    for (const key of PREF_KEYS) {
      const ts = parsed.message.stamps[key]?.ts;
      if (typeof ts === 'number' && Number.isFinite(ts) && ts > maxTs) maxTs = ts;
    }
    return maxTs;
  } catch {
    return 0;
  }
}
