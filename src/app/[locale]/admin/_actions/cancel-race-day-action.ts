'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import type { Locale } from '@/i18n/routing';
import { revalidateContentTags } from '@/lib/page-data';
import {
  adminCancelRaceDay,
  previewCancelRaceDay,
  type AdminCancelRaceDayResult,
  type CancelRaceDayExpectedSnapshot,
} from '@/modules/admin';
import {
  adminAuthError,
  parseNonNegativeInt,
  parsePositiveInt,
  revalidateAdminPaths,
  revalidateRaceDayPages,
} from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  makeAdminWarning,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

type Translator = Awaited<ReturnType<typeof getTranslations<'admin.cancelRaceDay'>>>;

/** Reads "JPY:8000,USD:4550". A part that cannot be read becomes -1, which matches no real total. */
function parseExpectedTotals(raw: string): CancelRaceDayExpectedSnapshot['totalsByCurrency'] {
  if (raw.trim().length === 0) return [];
  return raw.split(',').map((part) => {
    const [currency, amount] = part.trim().split(':');
    return currency === 'JPY' || currency === 'USD'
      ? { currency, amountMinor: parseNonNegativeInt(amount ?? '') }
      : { currency: 'JPY', amountMinor: -1 };
  });
}

function parseExpectedSnapshot(formData: FormData): CancelRaceDayExpectedSnapshot | undefined {
  if (!formData.has('expectedPendingOrders') || !formData.has('expectedRefundableOrders')) {
    return undefined;
  }
  return {
    pendingOrders: parseNonNegativeInt(readAdminFormString(formData, 'expectedPendingOrders')),
    refundableOrders: parseNonNegativeInt(readAdminFormString(formData, 'expectedRefundableOrders')),
    totalsByCurrency: parseExpectedTotals(readAdminFormString(formData, 'expectedTotals')),
  };
}

async function describeField(
  error: string,
  ctx: {
    viewer: Awaited<ReturnType<typeof readActionViewer>>;
    raceDayId: number;
    locale: Locale;
    t: Translator;
  },
): Promise<{ fieldId?: string; fieldLabel?: string }> {
  if (error === 'NOTE_REQUIRED' || error === 'NOTE_TOO_LONG') {
    return { fieldId: 'cancel-race-day-note', fieldLabel: ctx.t('noteLabel') };
  }
  if (error !== 'CONFIRMATION_MISMATCH') return {};
  const preview = await previewCancelRaceDay(db(), ctx.viewer, ctx.raceDayId);
  const venue = preview.ok ? preview.value?.venue : undefined;
  const venueName = ctx.locale === 'ja' && venue?.nameJa ? venue.nameJa : venue?.nameEn;
  return {
    fieldId: 'cancel-venue-confirm',
    fieldLabel: venueName ? ctx.t('confirmLabel', { venue: venueName }) : undefined,
  };
}

function describeCancelled(
  prev: AdminActionState,
  outcome: AdminCancelRaceDayResult,
  t: Translator,
  values: Record<string, string>,
): AdminActionState {
  const counts = { expired: outcome.expiredOrders, refunded: outcome.refundedOrders };
  if (outcome.remainingPendingOrders === 0 && outcome.remainingPaidOrders === 0) {
    return makeAdminSuccess(prev, t('cancelSuccess', counts));
  }
  const message = t('cancelIncomplete', {
    ...counts,
    remainingPending: outcome.remainingPendingOrders,
    remainingPaid: outcome.remainingPaidOrders,
  });
  return makeAdminWarning(prev, message, { values });
}

export async function cancelRaceDayAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.cancelRaceDay' });
  const viewer = await readActionViewer();
  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const values = {
    confirmVenueName: readAdminFormString(formData, 'confirmVenueName'),
    note: readAdminFormString(formData, 'note'),
  };

  const result = await adminCancelRaceDay(db(), viewer, {
    raceDayId,
    ...values,
    expectedSnapshot: parseExpectedSnapshot(formData),
  });
  if (result.ok) {
    revalidateContentTags(['races']);
    revalidateRaceDayPages(locale, slug);
    revalidateAdminPaths(locale, [
      '/admin/race-days',
      '/admin/orders',
      '/admin/audit',
      '/admin/recovery',
      '/admin',
    ]);
    return describeCancelled(prev, result.value, t, values);
  }

  const { error } = result;
  if (error === 'UNAUTHENTICATED' || error === 'FORBIDDEN') {
    return adminAuthError(prev, error, tShared, values);
  }
  if (typeof error === 'object') {
    revalidateRaceDayPages(locale, slug);
    return makeAdminError(prev, [{ message: t('errors.PREVIEW_CHANGED') }], {
      values: { ...values, previewChanged: 'true' },
      cancelPreview: error.latest,
    });
  }
  const field = await describeField(error, { viewer, raceDayId, locale, t });
  return makeAdminError(prev, [{ ...field, message: t(`errors.${error}`) }], { values });
}
