import { z } from 'zod';

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BAD_URL_CHARS_RE = /[\u0000-\u001f\u007f"<>]/;
const DECIMAL_NUMBER_RE = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const PG_INT4_MAX = 2_147_483_647;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export const VENUE_SURFACES = ['dirt', 'turf', 'synthetic'] as const;
export type VenueSurface = (typeof VENUE_SURFACES)[number];
const VENUE_SURFACE_SET = new Set<string>(VENUE_SURFACES);

export const VENUE_DISCIPLINES = ['gallop', 'harness', 'banei'] as const;
export type VenueDiscipline = (typeof VENUE_DISCIPLINES)[number];
const VENUE_DISCIPLINE_SET = new Set<string>(VENUE_DISCIPLINES);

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

function isValidHttpUrl(value: string): boolean {
  if (value.length === 0 || value !== value.trim() || /\s/.test(value) || BAD_URL_CHARS_RE.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname.length > 0 &&
      url.hostname !== '.' &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

export const slugSchema = z
  .string()
  .regex(SLUG_RE, 'slug phải chỉ gồm chữ thường ASCII, số và gạch nối');

export const nonEmptyText = z
  .string()
  .refine((v) => !v.includes('\u0000'), 'không được chứa ký tự NUL')
  .transform((v) => v.normalize('NFC').trim())
  .refine((v) => v.length > 0, 'không được để trống');

export const optionalText = z
  .string()
  .refine((v) => !v.includes('\u0000'), 'không được chứa ký tự NUL')
  .transform((v) => {
    const trimmed = v.normalize('NFC').trim();
    return trimmed.length === 0 ? null : trimmed;
  });

export const httpUrlSchema = z
  .string()
  .refine(isValidHttpUrl, 'source_url phải là URL http:// hoặc https:// hợp lệ');

export const dateSchema = z
  .string()
  .refine(isValidCalendarDate, 'ngày phải có dạng YYYY-MM-DD hợp lệ');

export const optionalDateSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => v === '' || isValidCalendarDate(v), 'phải trống hoặc có dạng YYYY-MM-DD hợp lệ')
  .transform((v) => (v === '' ? null : v));

export const timezoneSchema = z
  .string()
  .refine(isValidTimezone, 'timezone IANA không hợp lệ');

export const boolSchema = z.enum(['true', 'false']).transform((v) => v === 'true');

export const finiteNumber = (label: string, min: number, max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .refine(
      (v) => DECIMAL_NUMBER_RE.test(v) && Number.isFinite(Number(v)),
      `${label} phải là số hợp lệ`,
    )
    .transform((v) => Number(v))
    .refine((n) => n >= min && n <= max, `${label} phải nằm trong [${min}, ${max}]`);

export const integerInRange = (label: string, min: number, max: number) =>
  z
    .string()
    .refine((v) => /^-?\d+$/.test(v.trim()), `${label} phải là số nguyên`)
    .transform((v) => Number(v.trim()))
    .refine((n) => n >= min && n <= max, `${label} phải nằm trong [${min}, ${max}]`);

export const optionalPositiveInt = (label: string) =>
  z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v === '' || /^\d+$/.test(v), `${label} phải trống hoặc là số nguyên dương`)
    .transform((v) => (v === '' ? null : Number(v)))
    .refine(
      (n) => n === null || (Number.isSafeInteger(n) && n > 0 && n <= PG_INT4_MAX),
      `${label} phải nằm trong [1, ${PG_INT4_MAX}]`,
    );

export const optionalTimeSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => v === '' || TIME_RE.test(v), 'start_local phải trống hoặc có dạng HH:MM')
  .transform((v) => (v === '' ? null : v));

export const venueSurfaceSchema = z.string().transform((raw, ctx): VenueSurface[] => {
  if (raw.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'surface không được để trống (dùng dirt|turf|synthetic, cách nhau bằng ";")',
    });
    return z.NEVER;
  }
  const seen = new Set<VenueSurface>();
  for (const part of raw.split(';')) {
    if (!VENUE_SURFACE_SET.has(part)) {
      ctx.addIssue({
        code: 'custom',
        message: `surface chứa giá trị không hợp lệ "${part}" (chỉ nhận dirt, turf, synthetic cách nhau bằng ";")`,
      });
      return z.NEVER;
    }
    const surface = part as VenueSurface;
    if (seen.has(surface)) {
      ctx.addIssue({ code: 'custom', message: `surface bị trùng "${surface}"` });
      return z.NEVER;
    }
    seen.add(surface);
  }
  return VENUE_SURFACES.filter((s) => seen.has(s));
});

export const venueDisciplineSchema = z.string().transform((raw, ctx): VenueDiscipline[] => {
  if (raw.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'discipline không được để trống (dùng gallop|harness|banei, cách nhau bằng ";")',
    });
    return z.NEVER;
  }
  const seen = new Set<VenueDiscipline>();
  const ordered: VenueDiscipline[] = [];
  for (const part of raw.split(';')) {
    if (!VENUE_DISCIPLINE_SET.has(part)) {
      ctx.addIssue({
        code: 'custom',
        message: `discipline chứa giá trị không hợp lệ "${part}" (chỉ nhận gallop, harness, banei cách nhau bằng ";")`,
      });
      return z.NEVER;
    }
    const discipline = part as VenueDiscipline;
    if (seen.has(discipline)) {
      ctx.addIssue({ code: 'custom', message: `discipline bị trùng "${discipline}"` });
      return z.NEVER;
    }
    seen.add(discipline);
    ordered.push(discipline);
  }
  return ordered;
});
