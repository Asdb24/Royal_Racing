import { z } from 'zod';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HTTP_URL_RE = /^https?:\/\/\S+$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export const VENUE_SURFACES = ['dirt', 'turf', 'synthetic'] as const;
export type VenueSurface = (typeof VENUE_SURFACES)[number];
const VENUE_SURFACE_SET = new Set<string>(VENUE_SURFACES);

function isValidCalendarDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

function isValidTimezone(tz: string): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const slugSchema = z
  .string()
  .regex(SLUG_RE, 'slug phải chỉ gồm chữ thường ASCII, số và gạch nối');

const nonEmptyText = z
  .string()
  .refine((v) => v.trim().length > 0, 'không được để trống');

const optionalText = z.string().transform((v) => {
  const trimmed = v.trim();
  return trimmed.length === 0 ? null : v;
});

const httpUrlSchema = z
  .string()
  .regex(HTTP_URL_RE, 'source_url phải bắt đầu bằng http:// hoặc https://');

const dateSchema = z
  .string()
  .refine(isValidCalendarDate, 'ngày phải có dạng YYYY-MM-DD hợp lệ');

const optionalDateSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => v === '' || isValidCalendarDate(v), 'phải trống hoặc có dạng YYYY-MM-DD hợp lệ')
  .transform((v) => (v === '' ? null : v));

const boolSchema = z.enum(['true', 'false']).transform((v) => v === 'true');

const finiteNumber = (label: string, min: number, max: number) =>
  z
    .string()
    .refine((v) => v.trim() !== '' && Number.isFinite(Number(v)), `${label} phải là số hợp lệ`)
    .transform((v) => Number(v))
    .refine((n) => n >= min && n <= max, `${label} phải nằm trong [${min}, ${max}]`);

const integerInRange = (label: string, min: number, max: number) =>
  z
    .string()
    .refine((v) => /^-?\d+$/.test(v.trim()), `${label} phải là số nguyên`)
    .transform((v) => Number(v.trim()))
    .refine((n) => n >= min && n <= max, `${label} phải nằm trong [${min}, ${max}]`);

const optionalPositiveInt = (label: string) =>
  z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v === '' || /^\d+$/.test(v), `${label} phải trống hoặc là số nguyên dương`)
    .transform((v) => (v === '' ? null : Number(v)))
    .refine((n) => n === null || n > 0, `${label} phải lớn hơn 0`);

const optionalTimeSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => v === '' || TIME_RE.test(v), 'start_local phải trống hoặc có dạng HH:MM')
  .transform((v) => (v === '' ? null : v));

const venueSurfaceSchema = z
  .string()
  .transform((raw, ctx): VenueSurface[] => {
    if (raw.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'surface không được để trống (dùng dirt|turf|synthetic, cách nhau bằng ";")',
      });
      return z.NEVER;
    }
    const parts = raw.split(';');
    const seen = new Set<VenueSurface>();
    for (const part of parts) {
      if (!VENUE_SURFACE_SET.has(part)) {
        ctx.addIssue({
          code: 'custom',
          message: `surface chứa giá trị không hợp lệ "${part}" (chỉ nhận dirt, turf, synthetic cách nhau bằng ";")`,
        });
        return z.NEVER;
      }
      const surface = part as VenueSurface;
      if (seen.has(surface)) {
        ctx.addIssue({
          code: 'custom',
          message: `surface bị trùng "${surface}"`,
        });
        return z.NEVER;
      }
      seen.add(surface);
    }
    return VENUE_SURFACES.filter((s) => seen.has(s));
  });

export const venueRowSchema = z
  .object({
    slug: slugSchema,
    name_en: nonEmptyText,
    name_ja: optionalText,
    country: z.enum(['US', 'JP']),
    region: nonEmptyText,
    timezone: z.string().refine(isValidTimezone, 'timezone IANA không hợp lệ'),
    lat: finiteNumber('lat', -90, 90),
    lng: finiteNumber('lng', -180, 180),
    surface: venueSurfaceSchema,
    direction: z.enum(['left', 'right', 'straight']),
    discipline: z.enum(['gallop', 'harness', 'banei']),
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
    grade: z.enum(['G1', 'G2', 'G3', 'L']),
    pending_grade: z
      .enum(['', 'G1', 'G2', 'G3'])
      .transform((v) => (v === '' ? null : v)),
    surface: z.enum(['dirt', 'turf', 'synthetic', 'jump']),
    distance_m: integerInRange('distance_m', 1, 10000),
    obstacle: boolSchema,
    start_local: optionalTimeSchema,
    source_url: httpUrlSchema,
  })
  .strict();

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
  'us-graded.csv': 'us-graded',
  'us-listed.csv': 'us-listed',
} as const;

export type SourceGroup = (typeof SOURCE_GROUP_BY_FILENAME)[keyof typeof SOURCE_GROUP_BY_FILENAME];
