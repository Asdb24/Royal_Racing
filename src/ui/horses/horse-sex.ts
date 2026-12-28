export type HorseSexDisplay = 'stallion' | 'mare' | 'gelding' | 'colt' | 'filly';

export interface HorseSexInput {
  sex: 'horse' | 'mare' | 'gelding';
  foaledYear: number;
  active: boolean;
  recordAsOf?: string | null;
}

const DEFAULT_REFERENCE_YEAR = 2026;
const YOUNG_HORSE_MAX_AGE = 4;

export function resolveHorseSexKey(
  horse: HorseSexInput,
  referenceYear?: number,
): HorseSexDisplay {
  if (horse.sex === 'gelding') {
    return 'gelding';
  }

  const parsedRecordYear =
    horse.recordAsOf && /^\d{4}/.test(horse.recordAsOf)
      ? Number.parseInt(horse.recordAsOf.slice(0, 4), 10)
      : NaN;
  const refYear =
    referenceYear ??
    (Number.isSafeInteger(parsedRecordYear) ? parsedRecordYear : DEFAULT_REFERENCE_YEAR);
  const isYoung = horse.active && refYear - horse.foaledYear <= YOUNG_HORSE_MAX_AGE;

  if (horse.sex === 'horse') {
    return isYoung ? 'colt' : 'stallion';
  }
  return isYoung ? 'filly' : 'mare';
}
