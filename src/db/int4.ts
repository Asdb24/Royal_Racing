export const MAX_PG_INT4 = 2_147_483_647;

/** Ids are PostgreSQL integers, and a larger number makes the query fail instead of finding nothing. */
export function isPgId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_PG_INT4;
}
