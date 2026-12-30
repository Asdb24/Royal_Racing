'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { revalidateContentTags } from '@/lib/page-data';
import {
  getAdminRaceDay,
  getAdminRaceDayCurrency,
  MAX_PRICE_MINOR,
  updateStandPrices,
  type Currency,
} from '@/modules/admin';
import {
  adminAuthError,
  isAdminAuthError,
  parsePositiveInt,
  revalidateAdminPaths,
  revalidateRaceDayPages,
} from './form-support';
import { parseStandPrices, readStandPriceForm, standPriceFieldId } from './stand-prices-form-data';
import {
  makeAdminError,
  makeAdminSuccess,
  makeAdminWarning,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
  type StaleValueItem,
} from './types';
import { readActionViewer } from './viewer';

function withoutEmpty(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([, raw]) => raw.trim() !== ''));
}

async function readLatestPrices(
  viewer: Awaited<ReturnType<typeof readActionViewer>>,
  slug: string,
  currency: Currency,
  locale: Locale,
): Promise<StaleValueItem[] | undefined> {
  const day = slug ? await getAdminRaceDay(db(), viewer, slug) : null;
  const stands = day?.ok && day.value ? day.value.stands : [];
  if (stands.length === 0) return undefined;
  const t = await getTranslations({ locale, namespace: 'admin' });
  return stands.map((stand) => ({
    label: t('raceDayDetail.priceLabel', { stand: t(`stands.${stand.code}`), currency }),
    value:
      stand.priceMinor === null
        ? t('shared.emptyDash')
        : formatMoney(stand.priceMinor, currency, locale),
  }));
}

function buildPriceSaveResponse(
  prev: AdminActionState,
  changedCount: number,
  version: number,
  warnings: ReadonlyArray<{ slug: string }> | undefined,
  values: Record<string, string>,
  t: Awaited<ReturnType<typeof getTranslations<'admin.raceDayDetail'>>>,
): AdminActionState {
  const message =
    changedCount > 0 ? t('pricesUpdated', { count: changedCount, version }) : t('pricesNoChanges');
  if (warnings && warnings.length > 0) {
    const slugs = warnings.map((w) => w.slug).join(', ');
    return makeAdminWarning(prev, `${message} ${t('draftPackageWarning', { packages: slugs })}`, {
      values: withoutEmpty(values),
      version,
    });
  }
  return makeAdminSuccess(prev, message, { values: withoutEmpty(values), version });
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
  const { standIds, values } = readStandPriceForm(formData);

  const currencyRes = await getAdminRaceDayCurrency(db(), viewer, raceDayId);
  if (!currencyRes.ok) return adminAuthError(prev, currencyRes.error, tShared);
  const currency = currencyRes.value;
  if (!currency) return makeAdminError(prev, [{ message: t('errors.NOT_FOUND') }], { values });

  const staleError = async () =>
    makeAdminError(prev, [{ message: tShared('staleNotice') }], {
      values,
      stale: true,
      latestValues: await readLatestPrices(viewer, slug, currency, locale),
    });
  if (expectedVersion < 1) return staleError();
  const outOfRange = t('errors.OUT_OF_RANGE', {
    max: formatMoney(MAX_PRICE_MINOR[currency], currency, locale),
  });
  const { prices, errors } = parseStandPrices(standIds, values, currency, {
    FORMAT: t(currency === 'USD' ? 'errors.FORMAT_USD' : 'errors.FORMAT_JPY'),
    TOO_PRECISE: t('errors.TOO_PRECISE', { currency }),
    OUT_OF_RANGE: outOfRange,
  });
  if (errors.length > 0) return makeAdminError(prev, errors, { values });
  if (prices.length === 0) return makeAdminError(prev, [{ message: t('errors.NO_PRICE_ENTERED') }], { values });

  const result = await updateStandPrices(db(), viewer, { raceDayId, expectedVersion, prices });
  if (!result.ok) {
    const { error } = result;
    if (isAdminAuthError(error)) {
      return adminAuthError(prev, error, tShared, values);
    }
    if (typeof error !== 'string' && error.code === 'STALE') return staleError();
    const refused = typeof error === 'string'
      ? [{ message: t(`errors.${error}`) }]
      : error.standIds.map((id) => ({ fieldId: standPriceFieldId(id), message: outOfRange }));
    return makeAdminError(prev, refused, { values });
  }
  revalidateContentTags(['races']);
  revalidateRaceDayPages(locale, slug);
  revalidateAdminPaths(locale, ['/admin/race-days', '/admin/audit']);
  return buildPriceSaveResponse(prev, result.value.changedCount, result.value.version, result.value.warnings, values, t);
}
