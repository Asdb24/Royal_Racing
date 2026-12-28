import { z } from 'zod';
import { SLUG_RE, httpUrlSchema, slugSchema } from './field-schemas';

export const RACE_SERIES_DATE_RULES = [
  'first-sat-may',
  'day-before-first-sat-may',
  'offset-from-anchor',
] as const;

export type RaceSeriesDateRule = (typeof RACE_SERIES_DATE_RULES)[number];

export const raceSeriesRowSchema = z
  .object({
    slug: z.string().transform((v) => v.trim()).pipe(slugSchema),
    featured_rank: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v === '' || /^[1-9]\d*$/.test(v), 'featured_rank phải trống hoặc là số nguyên dương')
      .transform((v) => (v === '' ? null : Number(v)))
      .refine((n) => n === null || (Number.isSafeInteger(n) && n >= 1 && n <= 2_147_483_647), 'featured_rank vượt quá giới hạn integer'),
    date_rule: z
      .string()
      .transform((v) => v.trim())
      .pipe(
        z
          .enum(['', 'first-sat-may', 'day-before-first-sat-may', 'offset-from-anchor'])
          .transform((v): RaceSeriesDateRule | null => (v === '' ? null : v)),
      ),
    anchor_slug: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v === '' || SLUG_RE.test(v), 'anchor_slug phải trống hoặc là slug hợp lệ')
      .transform((v) => (v === '' ? null : v)),
    source_url: z.string().transform((v) => v.trim()).pipe(httpUrlSchema),
  })
  .strict()
  .refine(
    (r) =>
      r.date_rule === 'offset-from-anchor'
        ? r.anchor_slug !== null
        : r.anchor_slug === null,
    {
      path: ['anchor_slug'],
      message: 'anchor_slug bắt buộc khi date_rule=offset-from-anchor và phải trống ở các quy tắc khác',
    },
  )
  .superRefine((r, ctx) => {
    if (r.anchor_slug !== null && r.anchor_slug === r.slug) {
      ctx.addIssue({
        code: 'custom',
        path: ['anchor_slug'],
        message: `anchor_slug "${r.anchor_slug}" không được trỏ về chính slug "${r.slug}"`,
      });
    }
  });

export type RaceSeriesRow = z.infer<typeof raceSeriesRowSchema>;
