export function formatMoneyInput(
  priceMinor: number | null,
  currency: 'USD' | 'JPY',
): string {
  if (priceMinor === null) return '';
  if (currency === 'JPY') return String(Math.trunc(priceMinor));
  const whole = Math.floor(priceMinor / 100);
  const cents = Math.abs(priceMinor % 100);
  return `${whole}.${String(cents).padStart(2, '0')}`;
}
