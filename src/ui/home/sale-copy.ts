export interface SaleCopyKeys {
  ctaKey: 'chooseSeats' | 'seeRaceDay';
  showSalesNotOpen: boolean;
}

/**
 * Derive CTA and sales status notice from a single sale-state boolean.
 * Wire `canSell` to `src/ui/race-day/sale-state.ts` once that branch is merged.
 */
export function resolveSaleCopyKeys(canSell: boolean): SaleCopyKeys {
  return canSell
    ? { ctaKey: 'chooseSeats', showSalesNotOpen: false }
    : { ctaKey: 'seeRaceDay', showSalesNotOpen: true };
}
