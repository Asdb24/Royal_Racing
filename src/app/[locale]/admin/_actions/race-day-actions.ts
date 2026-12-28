'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { revalidateContentTags } from '@/lib/page-data';
import {
  changeRaceDayStatus,
  getAdminRaceDayCurrency,
  parseMoney,
  updateStandPrices,
  type Currency,
  type RaceDayStatus,
  type StandPriceInput,
} from '@/modules/admin';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
  type AdminFieldError,
} from './types';
import { readActionViewer } from './viewer';

const VALID_STATUSES = new Set<string>(['draft', 'on_sale', 'closed', 'finished', 'cancelled']);
const SAFE_SLUG_RE = /^[a-z0-9-]+$/i;
const MAX_PG_INT4 = 2_147_483_647;

function parsePositiveInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num >= 1 && num <= MAX_PG_INT4 ? num : 0;
}

function safeRevalidateSlug(locale: Parameters<typeof localizedPath>[0], slug: string): void {
  if (SAFE_SLUG_RE.test(slug)) {
    revalidatePath(localizedPath(locale, `/admin/race-days/${slug}`));
  }
}

export async function changeRaceDayStatusAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.raceDayDetail' });
  const tStatus = await getTranslations({ locale, namespace: 'admin.status' });
  const viewer = await readActionViewer();

  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const rawFrom = readAdminFormString(formData, 'from').trim();
  const rawTo = readAdminFormString(formData, 'to').trim();
  const from = (VALID_STATUSES.has(rawFrom) ? rawFrom : 'invalid') as RaceDayStatus;
  const to = (VALID_STATUSES.has(rawTo) ? rawTo : 'invalid') as RaceDayStatus;

  const result = await changeRaceDayStatus(db(), viewer, { raceDayId, from, to });
  if (!result.ok) {
    if (result.error === 'UNAUTHENTICATED') {
      return makeAdminError(prev, [{ message: tShared('unauthenticated') }]);
    }
    if (result.error === 'FORBIDDEN') {
      return makeAdminError(prev, [{ message: tShared('unauthorized') }]);
    }
    return makeAdminError(prev, [{ message: t(`errors.${result.error}`) }], {
      stale: result.error === 'STALE_STATUS',
    });
  }

  revalidateContentTags(['races']);
  safeRevalidateSlug(locale, slug);
  revalidatePath(localizedPath(locale, '/admin/race-days'));
  revalidatePath(localizedPath(locale, '/admin'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('statusUpdated', { status: tStatus(result.value.status) }), {
    version: result.value.version,
  });
}

function collectStandPriceInputs(
  formData: FormData,
  currency: Currency,
  formatMessage: (code: 'FORMAT' | 'TOO_PRECISE' | 'OUT_OF_RANGE') => string,
): {
  values: Record<string, string>;
  prices: StandPriceInput[];
  errors: AdminFieldError[];
} {
  const standIdsRaw = readAdminFormString(formData, 'standIds')
    .split(',')
    .map((s) => parsePositiveInt(s))
    .filter((id) => id > 0);
  const values: Record<string, string> = {};
  const prices: StandPriceInput[] = [];
  const errors: AdminFieldError[] = [];

  for (const standId of standIdsRaw) {
    const fieldName = `price_${standId}`;
    const fieldId = `price-stand-${standId}`;
    const raw = readAdminFormString(formData, fieldName);
    values[fieldName] = raw;
    if (raw.trim().length === 0) continue;
    const parsed = parseMoney(raw, currency);
    if (!parsed.ok) {
      errors.push({ fieldId, message: formatMessage(parsed.error) });
    } else {
      prices.push({ standId, priceMinor: parsed.value });
    }
  }
  return { values, prices, errors };
}

function mapPriceActionError(
  prev: AdminActionState,
  error: Exclude<Awaited<ReturnType<typeof updateStandPrices>>, { ok: true }>['error'],
  values: Record<string, string>,
  msgs: {
    unauthenticated: string;
    unauthorized: string;
    stale: string;
    outOfRange: string;
    byCode: (code: 'NOT_FOUND' | 'LOCKED_STATUS') => string;
  },
): AdminActionState {
  if (error === 'UNAUTHENTICATED' || error === 'FORBIDDEN') {
    return makeAdminError(prev, [
      { message: error === 'UNAUTHENTICATED' ? msgs.unauthenticated : msgs.unauthorized },
    ]);
  }
  if (typeof error === 'string') {
    return makeAdminError(prev, [{ message: msgs.byCode(error) }], { values });
  }
  if (error.code === 'STALE') {
    return makeAdminError(prev, [{ message: msgs.stale }], { values, stale: true });
  }
  const errs = error.standIds.map((standId) => ({
    fieldId: `price-stand-${standId}`,
    message: msgs.outOfRange,
  }));
  return makeAdminError(prev, errs.length > 0 ? errs : [{ message: msgs.outOfRange }], {
    values,
  });
}

function buildPricesSuccessState(
  prev: AdminActionState,
  locale: Parameters<typeof localizedPath>[0],
  slug: string,
  message: string,
  values: Record<string, string>,
  version: number,
): AdminActionState {
  revalidateContentTags(['races']);
  safeRevalidateSlug(locale, slug);
  revalidatePath(localizedPath(locale, '/admin/race-days'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  const savedNonEmpty = Object.fromEntries(
    Object.entries(values).filter(([, val]) => val.trim().length > 0),
  );
  return makeAdminSuccess(prev, message, { values: savedNonEmpty, version });
}

export async function updateStandPricesAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.raceDayDetail' });
  const viewer = await readActionViewer();
  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const currencyRes = await getAdminRaceDayCurrency(db(), viewer, raceDayId);
  if (!currencyRes.ok) {
    return makeAdminError(prev, [
      { message: tShared(currencyRes.error === 'UNAUTHENTICATED' ? 'unauthenticated' : 'unauthorized') },
    ]);
  }
  if (!currencyRes.value) {
    return makeAdminError(prev, [{ message: t('errors.NOT_FOUND') }]);
  }
  if (expectedVersion < 1) {
    return makeAdminError(prev, [{ message: tShared('staleNotice') }], { stale: true });
  }
  const currency: Currency = currencyRes.value;
  const collected = collectStandPriceInputs(formData, currency, (code) =>
    t(`errors.${code}`, { currency }),
  );
  if (collected.errors.length > 0) {
    return makeAdminError(prev, collected.errors, { values: collected.values });
  }
  if (collected.prices.length === 0) {
    return makeAdminError(prev, [{ message: t('errors.NO_PRICES') }], { values: collected.values });
  }
  const result = await updateStandPrices(db(), viewer, {
    raceDayId,
    expectedVersion,
    prices: collected.prices,
  });
  if (!result.ok) {
    return mapPriceActionError(prev, result.error, collected.values, {
      unauthenticated: tShared('unauthenticated'),
      unauthorized: tShared('unauthorized'),
      stale: tShared('staleNotice'),
      outOfRange: t('errors.OUT_OF_RANGE'),
      byCode: (code) => t(`errors.${code}`),
    });
  }
  const message =
    result.value.changedCount > 0
      ? t('pricesUpdated', { count: result.value.changedCount, version: result.value.version })
      : t('pricesNoChanges');
  return buildPricesSuccessState(prev, locale, slug, message, collected.values, result.value.version);
}
