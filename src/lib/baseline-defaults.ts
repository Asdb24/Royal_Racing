export type BaselineCountry = 'US' | 'JP';
export type BaselineStandCode = 'bend' | 'main' | 'finish' | 'standing';

export interface BaselineStandPricing {
  currency: 'USD' | 'JPY';
  prices: Record<BaselineStandCode, number>;
}

export const DEFAULT_STAND_PRICES: Record<BaselineCountry, BaselineStandPricing> = {
  US: {
    currency: 'USD',
    prices: { bend: 4500, main: 12000, finish: 28000, standing: 2500 },
  },
  JP: {
    currency: 'JPY',
    prices: { bend: 4000, main: 12000, finish: 30000, standing: 2000 },
  },
};

export const DEFAULT_REFUND_POLICY_VALUES = {
  fullBeforeHours: 168,
  partialBeforeHours: 48,
  partialBps: 5000,
};

export const DEFAULT_RACE_DAY_STATUS = 'on_sale' as const;
