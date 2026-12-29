const VENUE_CURRENCY_FK = 'race_day_stands_venue_currency_fk';

export function isVenueCurrencyFkError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current !== undefined && current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const rec = current as { code?: unknown; constraint?: unknown; message?: unknown; cause?: unknown };
    if (
      rec.code === '23503' &&
      (rec.constraint === VENUE_CURRENCY_FK ||
        (typeof rec.message === 'string' && rec.message.includes(VENUE_CURRENCY_FK)))
    ) {
      return true;
    }
    current = rec.cause;
  }
  return false;
}
