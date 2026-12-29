import { z } from 'zod';
import { SLUG_RE, httpUrlSchema, slugSchema } from './field-schemas';
import { zodFieldParams } from './zod-issue-map';

export const RACE_SERIES_DATE_RULES = [
  'first-sat-may',
  'day-before-first-sat-may',
  'offset-from-anchor',
] as const;

export type RaceSeriesDateRule = (typeof RACE_SERIES_DATE_RULES)[number];

const PG_INT4_MAX = 2_147_483_647;

export const raceSeriesRowSchema = z
  .object({
    slug: z.string().transform((v) => v.trim()).pipe(slugSchema),
    featured_rank: z
      .string()
      .transform((v) => v.trim())
      .refine(
        (v) => v === '' || /^[1-9]\d*$/.test(v),
        zodFieldParams({ code: 'INVALID_OPTIONAL_POSITIVE_INT', max: PG_INT4_MAX }),
      )
      .transform((v) => (v === '' ? null : Number(v)))
      .refine(
        (n) => n === null || (Number.isSafeInteger(n) && n >= 1 && n <= PG_INT4_MAX),
        zodFieldParams({ code: 'INVALID_OPTIONAL_POSITIVE_INT', max: PG_INT4_MAX }),
      ),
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
      .refine((v) => v === '' || SLUG_RE.test(v), zodFieldParams({ code: 'SLUG_FORMAT' }))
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
      ...zodFieldParams({ code: 'ANCHOR_RULE_MISMATCH' }),
    },
  )
  .superRefine((r, ctx) => {
    if (r.anchor_slug !== null && r.anchor_slug === r.slug) {
      ctx.addIssue({
        code: 'custom',
        path: ['anchor_slug'],
        params: { fieldIssue: { code: 'ANCHOR_SELF_REFERENCE', slug: r.slug } },
      });
    }
  });

export type RaceSeriesRow = z.infer<typeof raceSeriesRowSchema>;
