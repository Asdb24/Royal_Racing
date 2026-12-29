import { parseMoney, type Currency, type StandPriceInput } from '@/modules/admin';
import { parsePositiveInt } from './form-support';
import { readAdminFormString, type AdminFieldError } from './types';

type PriceErrorCode = 'FORMAT' | 'TOO_PRECISE' | 'OUT_OF_RANGE';

export function standPriceFieldId(standId: number): string {
  return `price-stand-${standId}`;
}

/** The prices as typed, so that a refused form can give them back unchanged. */
export function readStandPriceForm(formData: FormData): {
  standIds: number[];
  values: Record<string, string>;
} {
  const standIds = readAdminFormString(formData, 'standIds')
    .split(',')
    .map(parsePositiveInt)
    .filter((id) => id > 0);
  const values = Object.fromEntries(
    standIds.map((id) => [`price_${id}`, readAdminFormString(formData, `price_${id}`)]),
  );
  return { standIds, values };
}

/** Empty boxes are skipped: they mean "leave this price as it is". */
export function parseStandPrices(
  standIds: readonly number[],
  values: Readonly<Record<string, string>>,
  currency: Currency,
  messages: Readonly<Record<PriceErrorCode, string>>,
): { prices: StandPriceInput[]; errors: AdminFieldError[] } {
  const prices: StandPriceInput[] = [];
  const errors: AdminFieldError[] = [];
  for (const standId of standIds) {
    const raw = values[`price_${standId}`] ?? '';
    if (raw.trim() === '') continue;
    const parsed = parseMoney(raw, currency);
    if (parsed.ok) prices.push({ standId, priceMinor: parsed.value });
    else errors.push({ fieldId: standPriceFieldId(standId), message: messages[parsed.error] });
  }
  return { prices, errors };
}
