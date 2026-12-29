import { z } from 'zod';
import { addOnKindEnum } from '@/db/schema';

const INT4_MAX = 2_147_483_647;

const nonEmptyTrimmed = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => v.length > 0, { message: 'không được để trống' });

const positiveInt = z
  .string()
  .trim()
  .regex(/^\d+$/, { message: 'phải là số nguyên dương' })
  .transform((v) => Number(v))
  .refine((n) => Number.isSafeInteger(n) && n > 0 && n <= INT4_MAX, {
    message: `phải trong khoảng 1..${INT4_MAX}`,
  });

const nonNegativeInt = z
  .string()
  .trim()
  .regex(/^\d+$/, { message: 'phải là số nguyên không âm' })
  .transform((v) => Number(v))
  .refine((n) => Number.isSafeInteger(n) && n >= 0 && n <= INT4_MAX, {
    message: `phải trong khoảng 0..${INT4_MAX}`,
  });

export const addOnRowSchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'slug chỉ dùng chữ thường, số và dấu -' }),
  kind: z.enum(addOnKindEnum.enumValues),
  name_en: nonEmptyTrimmed,
  name_ja: nonEmptyTrimmed,
  name_vi: nonEmptyTrimmed,
  price_usd_minor: positiveInt,
  price_jpy_minor: positiveInt,
  capacity: nonNegativeInt,
});

export type AddOnRow = z.infer<typeof addOnRowSchema>;
