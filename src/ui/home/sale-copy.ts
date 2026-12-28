export interface SaleCopyKeys {
  ctaKey: 'chooseSeats' | 'seeRaceDay';
  showSalesNotOpen: boolean;
}

export function resolveSaleCopyKeys(canSell: boolean): SaleCopyKeys {
  return canSell
    ? { ctaKey: 'chooseSeats', showSalesNotOpen: false }
    : { ctaKey: 'seeRaceDay', showSalesNotOpen: true };
}
