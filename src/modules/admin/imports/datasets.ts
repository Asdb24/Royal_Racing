import { formatCsvCell } from '@/importer/csv-safety';
import type { SourceGroup } from '@/importer/rows';

export const IMPORT_DATASET_TYPES = [
  'jra-graded',
  'jra-listed',
  'nar-dirt',
  'nar-local',
  'banei',
  'us-graded',
  'us-listed',
  'us-harness',
  'venues',
  'horses',
  'horse-titles',
  'jockeys',
  'horse-jockeys',
  'venue-events-jp',
  'venue-events-us',
  'race-series',
] as const;

export type ImportDatasetType = (typeof IMPORT_DATASET_TYPES)[number];

export interface DatasetColumnSpec {
  name: string;
  required: boolean;
  example: string;
}

export interface DatasetMeta {
  type: ImportDatasetType;
  requiresSeason: boolean;
  sourceGroup?: SourceGroup;
  columns: readonly DatasetColumnSpec[];
}

const RACE_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'slug', required: true, example: 'tokyo-yushun' },
  { name: 'name_en', required: true, example: 'Tokyo Yushun' },
  { name: 'name_ja', required: false, example: '東京優駿' },
  { name: 'venue_slug', required: true, example: 'tokyo' },
  { name: 'on_date', required: true, example: '2029-05-27' },
  { name: 'date_status', required: true, example: 'confirmed' },
  { name: 'grade', required: false, example: 'G1' },
  { name: 'pending_grade', required: false, example: '' },
  { name: 'local_grade', required: false, example: '' },
  { name: 'surface', required: true, example: 'turf' },
  { name: 'distance_m', required: true, example: '2400' },
  { name: 'obstacle', required: true, example: 'false' },
  { name: 'start_local', required: false, example: '15:40' },
  { name: 'source_url', required: true, example: 'https://www.jra.go.jp/' },
];

const VENUE_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'slug', required: true, example: 'sample-park' },
  { name: 'name_en', required: true, example: 'Sample Park' },
  { name: 'name_ja', required: false, example: 'サンプル競馬場' },
  { name: 'country', required: true, example: 'JP' },
  { name: 'region', required: true, example: 'Tokyo' },
  { name: 'timezone', required: true, example: 'Asia/Tokyo' },
  { name: 'lat', required: true, example: '35.66' },
  { name: 'lng', required: true, example: '139.48' },
  { name: 'surface', required: true, example: 'dirt;turf' },
  { name: 'direction', required: true, example: 'left' },
  { name: 'discipline', required: true, example: 'gallop' },
  { name: 'organiser', required: true, example: 'JRA' },
  { name: 'status', required: true, example: 'active' },
  { name: 'circumference_m', required: false, example: '1609' },
  { name: 'source_url', required: true, example: 'https://example.com/venue' },
];

const HORSE_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'slug', required: true, example: 'sample-horse' },
  { name: 'name', required: true, example: 'Sample Horse' },
  { name: 'name_ja', required: false, example: '' },
  { name: 'country', required: true, example: 'JP' },
  { name: 'foaled_year', required: true, example: '2022' },
  { name: 'sex', required: true, example: 'horse' },
  { name: 'starts', required: true, example: '8' },
  { name: 'wins', required: true, example: '4' },
  { name: 'record_as_of', required: false, example: '2026-12-01' },
  { name: 'active', required: true, example: 'true' },
  { name: 'legend', required: true, example: 'false' },
  { name: 'silk_pattern', required: true, example: 'chevron' },
  { name: 'silk_color_a', required: true, example: '#14553A' },
  { name: 'silk_color_b', required: true, example: '#FFFFFF' },
  { name: 'source_url', required: true, example: 'https://example.com/horse' },
];

const HORSE_TITLE_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'horse_slug', required: true, example: 'sample-horse' },
  { name: 'title_en', required: true, example: 'Sample Derby' },
  { name: 'title_ja', required: true, example: 'サンプルダービー' },
  { name: 'title_vi', required: true, example: 'Sample Derby' },
  { name: 'year', required: true, example: '2025' },
];

const JOCKEY_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'slug', required: true, example: 'sample-jockey' },
  { name: 'name', required: true, example: 'Sample Jockey' },
  { name: 'name_ja', required: false, example: '' },
  { name: 'country', required: true, example: 'JP' },
  { name: 'note_en', required: true, example: 'Short profile note.' },
  { name: 'note_ja', required: true, example: 'プロフィール概要。' },
  { name: 'note_vi', required: true, example: 'Ghi chu ngan.' },
  { name: 'source_url', required: true, example: 'https://example.com/jockey' },
];

const HORSE_JOCKEY_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'horse_slug', required: true, example: 'sample-horse' },
  { name: 'jockey_slug', required: true, example: 'sample-jockey' },
];

const VENUE_EVENT_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'venue_slug', required: true, example: 'tokyo' },
  { name: 'year', required: true, example: '1933' },
  { name: 'on_date', required: false, example: '1933-11-08' },
  { name: 'kind', required: true, example: 'founding' },
  { name: 'title_en', required: true, example: 'Opening day' },
  { name: 'title_ja', required: true, example: '開場' },
  { name: 'title_vi', required: true, example: 'Ngay khai truong' },
  { name: 'summary_en', required: true, example: 'First meeting at Fuchu.' },
  { name: 'summary_ja', required: true, example: '府中での初開催。' },
  { name: 'summary_vi', required: true, example: 'Ngay dua dau tai Fuchu.' },
  { name: 'body_en', required: true, example: 'Opening day details.' },
  { name: 'body_ja', required: true, example: '開場日の詳細。' },
  { name: 'body_vi', required: true, example: 'Chi tiet ngay khai truong.' },
  { name: 'featured', required: true, example: 'true' },
  { name: 'horse_slugs', required: false, example: '' },
  { name: 'source_url', required: true, example: 'https://www.jra.go.jp/' },
];

const RACE_SERIES_COLUMNS: readonly DatasetColumnSpec[] = [
  { name: 'slug', required: true, example: 'tokyo-yushun' },
  { name: 'featured_rank', required: false, example: '2' },
  { name: 'date_rule', required: false, example: '' },
  { name: 'anchor_slug', required: false, example: '' },
  { name: 'source_url', required: false, example: 'https://www.jra.go.jp/' },
];

const SEASON_GROUPS: readonly SourceGroup[] = [
  'jra-graded', 'jra-listed', 'nar-dirt', 'nar-local', 'banei',
  'us-graded', 'us-listed', 'us-harness',
];

const DATASET_MAP = new Map<ImportDatasetType, DatasetMeta>();
for (const group of SEASON_GROUPS) {
  DATASET_MAP.set(group, { type: group, requiresSeason: true, sourceGroup: group, columns: RACE_COLUMNS });
}
DATASET_MAP.set('venues', { type: 'venues', requiresSeason: false, columns: VENUE_COLUMNS });
DATASET_MAP.set('horses', { type: 'horses', requiresSeason: false, columns: HORSE_COLUMNS });
DATASET_MAP.set('horse-titles', { type: 'horse-titles', requiresSeason: false, columns: HORSE_TITLE_COLUMNS });
DATASET_MAP.set('jockeys', { type: 'jockeys', requiresSeason: false, columns: JOCKEY_COLUMNS });
DATASET_MAP.set('horse-jockeys', { type: 'horse-jockeys', requiresSeason: false, columns: HORSE_JOCKEY_COLUMNS });
DATASET_MAP.set('venue-events-jp', { type: 'venue-events-jp', requiresSeason: false, columns: VENUE_EVENT_COLUMNS });
DATASET_MAP.set('venue-events-us', { type: 'venue-events-us', requiresSeason: false, columns: VENUE_EVENT_COLUMNS });
DATASET_MAP.set('race-series', { type: 'race-series', requiresSeason: false, columns: RACE_SERIES_COLUMNS });

export function isImportDatasetType(value: string): value is ImportDatasetType {
  return DATASET_MAP.has(value as ImportDatasetType);
}

export function getDatasetMeta(type: ImportDatasetType): DatasetMeta {
  return DATASET_MAP.get(type)!;
}

export function resolveDatasetFilename(type: ImportDatasetType, season?: number): string {
  const meta = getDatasetMeta(type);
  if (meta.requiresSeason) {
    return season === undefined ? `${type}.csv` : `seasons/${season}/${type}.csv`;
  }
  if (type === 'venue-events-jp') return 'venue-events.csv';
  if (type === 'venue-events-us') return 'venue-events-us.csv';
  return `${type}.csv`;
}

export function buildSampleCsv(type: ImportDatasetType): string {
  const meta = getDatasetMeta(type);
  const header = meta.columns.map((c) => formatCsvCell(c.name)).join(',');
  const exampleRow = meta.columns
    .map((c) => formatCsvCell(c.example, { neutralizeFormula: true }))
    .join(',');
  return `${header}\n${exampleRow}\n`;
}
