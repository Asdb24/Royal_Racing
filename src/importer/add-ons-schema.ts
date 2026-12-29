import { z } from 'zod';
import { addOnKindEnum } from '@/db/schema';
import { integerInRange, nonEmptyText, slugSchema } from './field-schemas';

const INT4_MAX = 2_147_483_647;

export const addOnRowSchema = z.object({
  slug: slugSchema,
  kind: z.enum(addOnKindEnum.enumValues),
  name_en: nonEmptyText,
  name_ja: nonEmptyText,
  name_vi: nonEmptyText,
  price_usd_minor: integerInRange(1, INT4_MAX),
  price_jpy_minor: integerInRange(1, INT4_MAX),
  capacity: integerInRange(0, INT4_MAX),
});

export type AddOnRow = z.infer<typeof addOnRowSchema>;
