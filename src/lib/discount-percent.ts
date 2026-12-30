/** Reads a percentage typed by staff ("10", "7.5" or "7,5") as basis points; null when it is not one. */
export function parseDiscountPercent(raw: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}
