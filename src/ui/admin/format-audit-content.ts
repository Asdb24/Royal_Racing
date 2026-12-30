export const CONTENT_FIELD_KEYS: Readonly<Record<string, string>> = {
  slug: 'slug',
  foaledYear: 'foaled_year',
  sex: 'sex',
  starts: 'starts',
  wins: 'wins',
  recordAsOf: 'record_as_of',
  active: 'active',
  legend: 'legend',
  silkPattern: 'silk_pattern',
  silkColorA: 'silk_color_a',
  silkColorB: 'silk_color_b',
  sourceUrl: 'source_url',
  noteEn: 'note_en',
  noteJa: 'note_ja',
  noteVi: 'note_vi',
  region: 'region',
  timezone: 'timezone',
  lat: 'lat',
  lng: 'lng',
  surface: 'surface',
  direction: 'direction',
  disciplines: 'discipline',
  organiser: 'organiser',
  circumferenceM: 'circumference_m',
  year: 'year',
  onDate: 'on_date',
  titleEn: 'title_en',
  titleJa: 'title_ja',
  titleVi: 'title_vi',
  summaryEn: 'summary_en',
  summaryJa: 'summary_ja',
  summaryVi: 'summary_vi',
  bodyEn: 'body_en',
  bodyJa: 'body_ja',
  bodyVi: 'body_vi',
  featured: 'featured',
  horseSlugs: 'horse_slugs',
};

const COUNTRY_VALUES = new Set(['US', 'JP']);
const SEX_VALUES = new Set(['horse', 'mare', 'gelding']);
const SILK_VALUES = new Set(['chevron', 'hoop', 'diamond', 'spot']);
const DIRECTION_VALUES = new Set(['left', 'right', 'straight']);
const ORGANISER_VALUES = new Set(['JRA', 'NAR', 'US']);
const VENUE_STATUS_VALUES = new Set(['active', 'seasonal', 'suspended', 'closed']);
const EVENT_KIND_VALUES = new Set(['founding', 'record', 'victory', 'shock', 'building']);
const SURFACE_VALUES = new Set(['dirt', 'turf', 'synthetic', 'jump']);
const DISCIPLINE_VALUES = new Set(['gallop', 'harness', 'banei']);

export function formatContentFieldLabel(
  key: string,
  entity: string | undefined,
  tContent?: (key: string) => string,
): string | null {
  if (!tContent) return null;
  if (entity === 'venue_event' && key === 'kind') {
    return tContent('fields.kind');
  }
  if (Object.hasOwn(CONTENT_FIELD_KEYS, key)) {
    return tContent(`fields.${CONTENT_FIELD_KEYS[key]}`);
  }
  return null;
}

export function formatContentScalarValue(
  key: string,
  val: string,
  entity: string | undefined,
  tContent?: (key: string) => string,
): string | null {
  if (!tContent) return null;
  if (key === 'country' && COUNTRY_VALUES.has(val)) return tContent(`options.country.${val}`);
  if (key === 'sex' && SEX_VALUES.has(val)) return tContent(`options.sex.${val}`);
  if (key === 'silkPattern' && SILK_VALUES.has(val)) return tContent(`options.silk.${val}`);
  if (key === 'direction' && DIRECTION_VALUES.has(val)) return tContent(`options.direction.${val}`);
  if (key === 'organiser' && ORGANISER_VALUES.has(val)) return tContent(`options.organiser.${val}`);
  if (key === 'status' && entity === 'venue' && VENUE_STATUS_VALUES.has(val)) {
    return tContent(`options.venueStatus.${val}`);
  }
  if (key === 'kind' && entity === 'venue_event' && EVENT_KIND_VALUES.has(val)) {
    return tContent(`options.eventKind.${val}`);
  }
  return null;
}

export function formatContentArrayValue(
  key: string,
  items: readonly string[],
  tContent?: (key: string) => string,
): string | null {
  if (!tContent) return null;
  if (key === 'surface') {
    return items.map((item) => (SURFACE_VALUES.has(item) ? tContent(`options.surface.${item}`) : item)).join(', ');
  }
  if (key === 'disciplines') {
    return items.map((item) => (DISCIPLINE_VALUES.has(item) ? tContent(`options.discipline.${item}`) : item)).join(', ');
  }
  return null;
}
