'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { requireActor } from '@/modules/access';
import {
  getSettings,
  readSettingsSnapshot,
  updateSettings,
  type AdminSettingsValues,
  type SettingsFieldKey,
} from '@/modules/admin';
import { checkDemoAdminAction } from '@/modules/demo';
import { revalidateAdminPaths } from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
  type AdminFieldError,
  type StaleValueItem,
} from './types';
import { readActionViewer } from './viewer';

const FIELD_INPUT_IDS: Record<SettingsFieldKey, string> = {
  holdMinutes: 'setting-hold-minutes',
  holdExtensions: 'setting-hold-extensions',
  ticketsPerDay: 'setting-tickets-per-day',
  salesCloseMinutes: 'setting-sales-close-minutes',
  transferExpiryHours: 'setting-transfer-expiry-hours',
  waitlistOfferMinutes: 'setting-waitlist-offer-minutes',
  ballotClaimHours: 'setting-ballot-claim-hours',
  maxAlertsPerUser: 'setting-max-alerts-per-user',
  refundFullHours: 'setting-refund-full-hours',
  refundPartialHours: 'setting-refund-partial-hours',
  refundPartialBps: 'setting-refund-partial-percent',
};

const FORM_FIELDS = [
  { key: 'holdMinutes', name: 'holdMinutes', multiplier: 1 },
  { key: 'holdExtensions', name: 'holdExtensions', multiplier: 1 },
  { key: 'ticketsPerDay', name: 'ticketsPerDay', multiplier: 1 },
  { key: 'salesCloseMinutes', name: 'salesCloseMinutes', multiplier: 1 },
  { key: 'transferExpiryHours', name: 'transferExpiryHours', multiplier: 1 },
  { key: 'waitlistOfferMinutes', name: 'waitlistOfferMinutes', multiplier: 1 },
  { key: 'ballotClaimHours', name: 'ballotClaimHours', multiplier: 1 },
  { key: 'maxAlertsPerUser', name: 'maxAlertsPerUser', multiplier: 1 },
  { key: 'refundFullHours', name: 'refundFullHours', multiplier: 1 },
  { key: 'refundPartialHours', name: 'refundPartialHours', multiplier: 1 },
  { key: 'refundPartialBps', name: 'refundPartialPercent', multiplier: 100 },
] as const;

function parseWholeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseFormValues(
  formData: FormData,
  fallbackTransferExpiryHours: number,
  fallbackWaitlistOfferMinutes: number,
): {
  rawValues: Record<string, string>;
  parsed: AdminSettingsValues;
  parseErrors: Array<{ key: SettingsFieldKey; fieldId: string }>;
} {
  const rawValues: Record<string, string> = {};
  const parseErrors: Array<{ key: SettingsFieldKey; fieldId: string }> = [];
  const parsed: AdminSettingsValues = {
    holdMinutes: 0,
    holdExtensions: 0,
    ticketsPerDay: 0,
    salesCloseMinutes: 0,
    transferExpiryHours: fallbackTransferExpiryHours,
    waitlistOfferMinutes: fallbackWaitlistOfferMinutes,
    ballotClaimHours: 0,
    maxAlertsPerUser: 0,
    refundFullHours: 0,
    refundPartialHours: 0,
    refundPartialBps: 0,
  };

  for (const field of FORM_FIELDS) {
    if (field.key === 'transferExpiryHours' && formData.get(field.name) === null) {
      rawValues[field.name] = String(fallbackTransferExpiryHours);
      continue;
    }
    if (field.key === 'waitlistOfferMinutes' && formData.get(field.name) === null) {
      rawValues[field.name] = String(fallbackWaitlistOfferMinutes);
      continue;
    }
    const raw = readAdminFormString(formData, field.name);
    rawValues[field.name] = raw;
    const num = parseWholeInt(raw);
    if (num === null) {
      parseErrors.push({ key: field.key, fieldId: FIELD_INPUT_IDS[field.key] });
    } else {
      parsed[field.key] = num * field.multiplier;
    }
  }

  return { rawValues, parsed, parseErrors };
}

function buildLatestSettingsValues(
  values: AdminSettingsValues,
  labels: Record<SettingsFieldKey, string>,
): StaleValueItem[] {
  return [
    { label: labels.holdMinutes, value: String(values.holdMinutes) },
    { label: labels.holdExtensions, value: String(values.holdExtensions) },
    { label: labels.ticketsPerDay, value: String(values.ticketsPerDay) },
    { label: labels.salesCloseMinutes, value: String(values.salesCloseMinutes) },
    { label: labels.transferExpiryHours, value: String(values.transferExpiryHours) },
    { label: labels.waitlistOfferMinutes, value: String(values.waitlistOfferMinutes) },
    { label: labels.ballotClaimHours, value: String(values.ballotClaimHours) },
    { label: labels.maxAlertsPerUser, value: String(values.maxAlertsPerUser) },
    { label: labels.refundFullHours, value: String(values.refundFullHours) },
    { label: labels.refundPartialHours, value: String(values.refundPartialHours) },
    { label: labels.refundPartialBps, value: `${Math.round(values.refundPartialBps / 100)}%` },
  ];
}

function mapSettingsError(
  prev: AdminActionState,
  error: Exclude<Awaited<ReturnType<typeof updateSettings>>, { ok: true }>['error'] | 'DEMO_READ_ONLY',
  rawValues: Record<string, string> | undefined,
  msgs: {
    unauthenticated: string;
    unauthorized: string;
    demoReadOnly: string;
    stale: string;
    labels: Record<SettingsFieldKey, string>;
    byCode: (code: 'INVALID_INTEGER' | 'OUT_OF_RANGE' | 'PARTIAL_AFTER_FULL') => string;
  },
  latestValues?: StaleValueItem[],
): AdminActionState {
  if (error === 'UNAUTHENTICATED') {
    return makeAdminError(prev, [{ message: msgs.unauthenticated }], { values: rawValues });
  }
  if (error === 'FORBIDDEN') {
    return makeAdminError(prev, [{ message: msgs.unauthorized }], { values: rawValues });
  }
  if (error === 'DEMO_READ_ONLY') {
    return makeAdminError(prev, [{ message: msgs.demoReadOnly }], { values: rawValues });
  }
  if (error.code === 'STALE') {
    return makeAdminError(prev, [{ message: msgs.stale }], {
      values: rawValues,
      stale: true,
      latestValues,
    });
  }
  const errs: AdminFieldError[] = [];
  for (const [k, code] of Object.entries(error.fields)) {
    const fieldKey = k as SettingsFieldKey;
    if (!code) continue;
    errs.push({
      fieldId: FIELD_INPUT_IDS[fieldKey],
      fieldLabel: msgs.labels[fieldKey],
      message: msgs.byCode(code),
    });
  }
  return makeAdminError(prev, errs, { values: rawValues });
}

function formatSavedSettingsValues(values: AdminSettingsValues): Record<string, string> {
  return {
    holdMinutes: String(values.holdMinutes),
    holdExtensions: String(values.holdExtensions),
    ticketsPerDay: String(values.ticketsPerDay),
    salesCloseMinutes: String(values.salesCloseMinutes),
    transferExpiryHours: String(values.transferExpiryHours),
    waitlistOfferMinutes: String(values.waitlistOfferMinutes),
    ballotClaimHours: String(values.ballotClaimHours),
    maxAlertsPerUser: String(values.maxAlertsPerUser),
    refundFullHours: String(values.refundFullHours),
    refundPartialHours: String(values.refundPartialHours),
    refundPartialPercent: String(Math.round(values.refundPartialBps / 100)),
  };
}

async function fetchLatestSettings(
  viewer: Awaited<ReturnType<typeof readActionViewer>>,
  labels: Record<SettingsFieldKey, string>,
): Promise<StaleValueItem[] | undefined> {
  const latestRes = await getSettings(db(), viewer);
  return latestRes.ok ? buildLatestSettingsValues(latestRes.value.values, labels) : undefined;
}

function settingsLabels(t: Awaited<ReturnType<typeof getTranslations<'admin.settings'>>>): Record<SettingsFieldKey, string> {
  return {
    holdMinutes: t('holdMinutesLabel'),
    holdExtensions: t('holdExtensionsLabel'),
    ticketsPerDay: t('ticketsPerDayLabel'),
    salesCloseMinutes: t('salesCloseMinutesLabel'),
    transferExpiryHours: t('transferExpiryHoursLabel'),
    waitlistOfferMinutes: t('waitlistOfferMinutesLabel'),
    ballotClaimHours: t('ballotClaimHoursLabel'),
    maxAlertsPerUser: t('maxAlertsPerUserLabel'),
    refundFullHours: t('refundFullHoursLabel'),
    refundPartialHours: t('refundPartialHoursLabel'),
    refundPartialBps: t('refundPartialPercentLabel'),
  };
}

export async function saveSettingsAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.settings' });
  const labels = settingsLabels(t);
  const msgs = {
    unauthenticated: tShared('unauthenticated'),
    unauthorized: tShared('unauthorized'),
    demoReadOnly: tShared('demoReadOnly'),
    stale: tShared('staleNotice'),
    labels,
    byCode: (code: 'INVALID_INTEGER' | 'OUT_OF_RANGE' | 'PARTIAL_AFTER_FULL') => t(`errors.${code}`),
  };
  const viewer = await readActionViewer();
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return mapSettingsError(prev, auth.error, undefined, msgs);
  if (checkDemoAdminAction(auth.value, 'saveSettingsAction') !== 'ALLOW') {
    return mapSettingsError(prev, 'DEMO_READ_ONLY', undefined, msgs);
  }

  const needFallback =
    formData.get('transferExpiryHours') === null || formData.get('waitlistOfferMinutes') === null;
  const fallbackSnap = needFallback ? await readSettingsSnapshot(db()) : null;
  const { rawValues, parsed, parseErrors } = parseFormValues(
    formData,
    fallbackSnap?.values.transferExpiryHours ?? 0,
    fallbackSnap?.values.waitlistOfferMinutes ?? 0,
  );
  const expectedVersion = parseWholeInt(readAdminFormString(formData, 'version'));
  if (expectedVersion === null || expectedVersion < 1) {
    return mapSettingsError(prev, { code: 'STALE' }, rawValues, msgs, await fetchLatestSettings(viewer, labels));
  }
  if (parseErrors.length > 0) {
    return makeAdminError(
      prev,
      parseErrors.map((e) => ({ fieldId: e.fieldId, fieldLabel: labels[e.key], message: t('errors.INVALID_INTEGER') })),
      { values: rawValues },
    );
  }
  const result = await updateSettings(db(), viewer, { expectedVersion, values: parsed });
  if (!result.ok) {
    const isStale = typeof result.error === 'object' && result.error.code === 'STALE';
    const latestValues = isStale ? await fetchLatestSettings(viewer, labels) : undefined;
    return mapSettingsError(prev, result.error, rawValues, msgs, latestValues);
  }
  revalidateAdminPaths(locale, ['/admin/settings', '/admin', '/admin/audit']);
  return makeAdminSuccess(prev, t('savedMessage', { version: result.value.version }), {
    version: result.value.version,
    values: formatSavedSettingsValues(result.value.values),
  });
}
