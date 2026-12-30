import { describe, expect, it } from 'vitest';
import { isBundleOnSale } from './package-format';

describe('isBundleOnSale', () => {
  it('is true only while the bundle and every one of its days are on sale', () => {
    expect(isBundleOnSale({ status: 'on_sale', days: [{ status: 'on_sale' }, { status: 'on_sale' }] })).toBe(true);
    for (const status of ['draft', 'closed', 'finished', 'cancelled'] as const) {
      expect(isBundleOnSale({ status: 'on_sale', days: [{ status: 'on_sale' }, { status }] }), status).toBe(false);
    }
    expect(isBundleOnSale({ status: 'closed', days: [{ status: 'on_sale' }] })).toBe(false);
    expect(isBundleOnSale({ status: 'on_sale', days: [] })).toBe(false);
  });
});
