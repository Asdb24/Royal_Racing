import { z } from 'zod';
import {
  HEX_COLOR_RE,
  SLUG_RE,
  VENUE_DISCIPLINES,
  VENUE_SURFACES,
  boolSchema,
  dateSchema,
  finiteNumber,
  httpUrlSchema,
  integerInRange,
  nonEmptyText,
  optionalDateSchema,
  optionalPositiveInt,
  optionalText,
  optionalTimeSchema,
  slugSchema,
  timezoneSchema,
  venueDisciplineSchema,
  venueSurfaceSchema,
  type VenueDiscipline,
  type VenueSurface,
} from './field-schemas';

export { VENUE_DISCIPLINES, VENUE_SURFACES, type VenueDiscipline, type VenueSurface };

export const venueRowSchema = z
  .object({
    slug: slugSchema,
    name_en: nonEmptyText,
    name_ja: optionalText,
    country: z.enum(['US', 'JP']),
    region: nonEmptyText,
    timezone: timezoneSchema,
    lat: finiteNumber('lat', -90, 90),
    lng: finiteNumber('lng', -180, 180),
    surface: venueSurfaceSchema,
    direction: z.enum(['left', 'right', 'straight']),
    discipline: venueDisciplineSchema,
    organiser: z.enum(['JRA', 'NAR', 'US']),
    status: z.enum(['active', 'seasonal', 'suspended', 'closed']),
    circumference_m: optionalPositiveInt('circumference_m'),
    source_url: httpUrlSchema,
  })
  .strict();

export type VenueRow = z.infer<typeof venueRowSchema>;

export const raceRowSchema = z
  .object({
    slug: slugSchema,
    name_en: nonEmptyText,
    name_ja: optionalText,
    venue_slug: slugSchema,
    on_date: dateSchema,
    date_status: z.enum(['confirmed', 'tentative']),
    grade: z
      .enum(['', 'G1', 'G2', 'G3', 'L'])
      .transform((v) => (v === '' ? null : v)),
    pending_grade: z
      .enum(['', 'G1', 'G2', 'G3'])
      .transform((v) => (v === '' ? null : v)),
    local_grade: z
      .string()
      .optional()
      .transform((v) => {
        if (v === undefined) return null;
        const trimmed = v.trim();
        return trimmed.length === 0 ? null : trimmed;
      }),
    surface: z.enum(['dirt', 'turf', 'synthetic', 'jump']),
    distance_m: integerInRange('distance_m', 1, 10000),
    obstacle: boolSchema,
    start_local: optionalTimeSchema,
    source_url: httpUrlSchema,
  })
  .strict()
  .refine((r) => r.obstacle === (r.surface === 'jump'), {
    path: ['obstacle'],
    message: 'obstacle phải bằng true khi và chỉ khi surface là jump',
  });

export type RaceRow = z.infer<typeof raceRowSchema>;

export const horseRowSchema = z
  .object({
    slug: slugSchema,
    name: nonEmptyText,
    name_ja: optionalText,
    country: z.enum(['US', 'JP']),
    foaled_year: integerInRange('foaled_year', 1700, 2100),
    sex: z.enum(['horse', 'mare', 'gelding']),
    starts: integerInRange('starts', 0, 1000),
    wins: integerInRange('wins', 0, 1000),
    record_as_of: optionalDateSchema,
    active: boolSchema,
    legend: boolSchema,
    silk_pattern: z.enum(['chevron', 'hoop', 'diamond', 'spot']),
    silk_color_a: z.string().regex(HEX_COLOR_RE, 'silk_color_a phải có dạng #RRGGBB'),
    silk_color_b: z.string().regex(HEX_COLOR_RE, 'silk_color_b phải có dạng #RRGGBB'),
    source_url: httpUrlSchema,
  })
  .strict()
  .refine((r) => r.wins <= r.starts, {
    path: ['wins'],
    message: 'wins không được lớn hơn starts',
  })
  .refine((r) => !r.active || r.record_as_of !== null, {
    path: ['record_as_of'],
    message: 'record_as_of bắt buộc khi active=true',
  });

export type HorseRow = z.infer<typeof horseRowSchema>;

export const horseTitleRowSchema = z
  .object({
    horse_slug: slugSchema,
    title_en: nonEmptyText,
    title_ja: nonEmptyText,
    title_vi: nonEmptyText,
    year: integerInRange('year', 1700, 2100),
  })
  .strict();

export type HorseTitleRow = z.infer<typeof horseTitleRowSchema>;

export const jockeyRowSchema = z
  .object({
    slug: slugSchema,
    name: nonEmptyText,
    name_ja: optionalText,
    country: z.enum(['US', 'JP']),
    note_en: nonEmptyText,
    note_ja: nonEmptyText,
    note_vi: nonEmptyText,
    source_url: httpUrlSchema,
  })
  .strict();

export type JockeyRow = z.infer<typeof jockeyRowSchema>;

export const horseJockeyRowSchema = z
  .object({
    horse_slug: slugSchema,
    jockey_slug: slugSchema,
  })
  .strict();

export type HorseJockeyRow = z.infer<typeof horseJockeyRowSchema>;

export const venueEventRowSchema = z
  .object({
    venue_slug: slugSchema,
    year: integerInRange('year', 1700, 2100),
    on_date: optionalDateSchema,
    kind: z.enum(['founding', 'record', 'victory', 'shock', 'building']),
    title_en: nonEmptyText,
    title_ja: nonEmptyText,
    title_vi: nonEmptyText,
    summary_en: nonEmptyText,
    summary_ja: nonEmptyText,
    summary_vi: nonEmptyText,
    body_en: nonEmptyText,
    body_ja: nonEmptyText,
    body_vi: nonEmptyText,
    featured: boolSchema,
    horse_slugs: z
      .string()
      .transform((v) =>
        v
          .split(';')
          .map((s) => s.trim())
          .filter((s) => s.length > 0),
      )
      .refine(
        (slugs) => slugs.every((s) => SLUG_RE.test(s)),
        'horse_slugs chứa slug không hợp lệ',
      ),
    source_url: httpUrlSchema,
  })
  .strict()
  .refine((r) => r.on_date === null || r.on_date.startsWith(`${r.year}-`), {
    path: ['on_date'],
    message: 'năm của on_date phải khớp với year',
  });

export type VenueEventRow = z.infer<typeof venueEventRowSchema>;

export const VENUE_EVENT_FILENAMES = ['venue-events.csv', 'venue-events-us.csv'] as const;
export type VenueEventFilename = (typeof VENUE_EVENT_FILENAMES)[number];

export const SOURCE_GROUP_BY_FILENAME = {
  'jra-graded.csv': 'jra-graded',
  'jra-listed.csv': 'jra-listed',
  'nar-dirt.csv': 'nar-dirt',
  'nar-local.csv': 'nar-local',
  'banei.csv': 'banei',
  'us-graded.csv': 'us-graded',
  'us-listed.csv': 'us-listed',
  'us-harness.csv': 'us-harness',
} as const;

export type SourceGroup = (typeof SOURCE_GROUP_BY_FILENAME)[keyof typeof SOURCE_GROUP_BY_FILENAME];
export type Discipline = VenueDiscipline;

export const DISCIPLINE_BY_SOURCE_GROUP: Record<SourceGroup, Discipline> = {
  'jra-graded': 'gallop',
  'jra-listed': 'gallop',
  'nar-dirt': 'gallop',
  'nar-local': 'gallop',
  banei: 'banei',
  'us-graded': 'gallop',
  'us-listed': 'gallop',
  'us-harness': 'harness',
};
