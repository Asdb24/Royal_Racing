export const CONTENT_CACHE_TAGS = {
  races: 'races',
  venues: 'venues',
  horses: 'horses',
} as const;

export const ALL_CONTENT_CACHE_TAGS = ['races', 'venues', 'horses'] as const;

export type ContentCacheTag = (typeof ALL_CONTENT_CACHE_TAGS)[number];

const ISO_UTC_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export function resolveImportCacheTags(
  files: readonly { file: string }[],
): ContentCacheTag[] {
  const tags = new Set<ContentCacheTag>();

  for (const entry of files) {
    const normalized = entry.file.replace(/\\/g, '/').toLowerCase();
    if (
      normalized.startsWith('seasons/') ||
      normalized === 'add-ons.csv' ||
      normalized === 'race-series.csv'
    ) {
      tags.add('races');
    } else if (
      normalized === 'venues.csv' ||
      normalized.startsWith('venue-events')
    ) {
      tags.add('venues');
    } else if (
      normalized === 'horses.csv' ||
      normalized === 'horse-titles.csv' ||
      normalized === 'jockeys.csv' ||
      normalized === 'horse-jockeys.csv'
    ) {
      tags.add('horses');
    }
  }

  if (tags.size === 0) {
    return [...ALL_CONTENT_CACHE_TAGS];
  }
  return ALL_CONTENT_CACHE_TAGS.filter((tag) => tags.has(tag));
}

export function reviveDates<T>(value: T): T {
  if (typeof value === 'string' && ISO_UTC_TIMESTAMP_RE.test(value)) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed as unknown as T;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => reviveDates(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = reviveDates(entry);
    }
    return out as T;
  }
  return value;
}
