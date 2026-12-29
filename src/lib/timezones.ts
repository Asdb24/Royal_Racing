const PRIORITY_TIMEZONES = [
  'Asia/Tokyo',
  'America/New_York',
  'America/Kentucky/Louisville',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'UTC',
] as const;

let cachedTimezones: readonly string[] | null = null;

export function getSupportedTimezones(): readonly string[] {
  if (cachedTimezones) return cachedTimezones;
  const intlZones =
    typeof Intl !== 'undefined' && typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('timeZone')
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tz of [...PRIORITY_TIMEZONES, ...intlZones]) {
    if (!seen.has(tz)) {
      seen.add(tz);
      out.push(tz);
    }
  }
  cachedTimezones = out;
  return cachedTimezones;
}
