import { describe, expect, it } from 'vitest';
import { addOnRowSchema } from './add-ons-schema';

const BASE_ROW = {
  slug: 'royal-demo-parking',
  kind: 'parking',
  name_en: 'Parking',
  name_ja: '駐車券',
  name_vi: 'Gửi xe',
  price_usd_minor: '1500',
  price_jpy_minor: '2000',
  capacity: '100',
};

describe('addOnRowSchema int4 bounds (D-9)', () => {
  it('accepts values up to INT4_MAX and rejects values exceeding INT4_MAX', () => {
    expect(
      addOnRowSchema.safeParse({
        ...BASE_ROW,
        price_usd_minor: '2147483647',
        price_jpy_minor: '2147483647',
        capacity: '2147483647',
      }).success,
    ).toBe(true);

    expect(
      addOnRowSchema.safeParse({ ...BASE_ROW, price_usd_minor: '2147483648' }).success,
    ).toBe(false);
    expect(
      addOnRowSchema.safeParse({ ...BASE_ROW, price_jpy_minor: '2147483648' }).success,
    ).toBe(false);
    expect(
      addOnRowSchema.safeParse({ ...BASE_ROW, capacity: '2147483648' }).success,
    ).toBe(false);
  });
});
