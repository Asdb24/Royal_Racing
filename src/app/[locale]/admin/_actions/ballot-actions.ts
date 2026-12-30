'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { parseDateTimeLocalInZone } from '@/lib/ballot-datetime';
import { viewerTimeZone } from '@/lib/dates';
import { revalidateContentTags } from '@/lib/page-data';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';
import { requireActor } from '@/modules/access';
import { enqueueRaceAlertFanout } from '@/modules/alerts';
import { createLottery, drawLottery } from '@/modules/ballot';
import { checkDemoAdminAction } from '@/modules/demo';
import {
  adminAuthError,
  isAdminAuthError,
  parsePositiveInt,
  revalidateAdminPaths,
  revalidateRaceDayPages,
} from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
  type AdminFieldError,
} from './types';
import { readActionViewer } from './viewer';

function revalidatePublicBallot(
  locale: ReturnType<typeof readAdminLocale>,
  slug: string,
  lotteryId?: number,
): void {
  revalidateContentTags(['races']);
  revalidateRaceDayPages(locale, slug);
  const paths = ['/ballot', '/admin/race-days', '/admin/audit', '/admin'];
  if (slug) paths.push(`/race-days/${slug}`);
  if (lotteryId) paths.push(`/ballot/${lotteryId}/proof`);
  revalidateAdminPaths(locale, paths);
}

type BallotAdminTranslator = Awaited<ReturnType<typeof getTranslations<'ballot.admin'>>>;

function validateCreateFields(input: {
  opensRaw: string;
  closesRaw: string;
  hoursRaw: string;
  locale: ReturnType<typeof readAdminLocale>;
  t: BallotAdminTranslator;
}):
  | { ok: true; opensAt: Date; closesAt: Date; claimHours: number }
  | { ok: false; errors: AdminFieldError[] } {
  const tz = viewerTimeZone(input.locale);
  const opensAt = parseDateTimeLocalInZone(input.opensRaw, tz);
  const closesAt = parseDateTimeLocalInZone(input.closesRaw, tz);
  const claimHours = parsePositiveInt(input.hoursRaw);
  const tzLabel = formatReadableTimeZoneAbbr(opensAt ?? new Date(), tz, input.locale);

  const errors: AdminFieldError[] = [];
  if (!opensAt) {
    errors.push({
      fieldId: 'ballot-opens-at',
      fieldLabel: input.t('opensLabel', { tz: tzLabel }),
      message: input.t('errors.INVALID_WINDOW'),
    });
  }
  if (!closesAt) {
    errors.push({
      fieldId: 'ballot-closes-at',
      fieldLabel: input.t('closesLabel', { tz: tzLabel }),
      message: input.t('errors.INVALID_WINDOW'),
    });
  }
  if (claimHours < 1 || claimHours > 168) {
    errors.push({
      fieldId: 'ballot-claim-hours',
      fieldLabel: input.t('claimHoursLabel'),
      message: input.t('errors.INVALID_WINDOW'),
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, opensAt: opensAt!, closesAt: closesAt!, claimHours };
}

export async function createLotteryAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const slug = readAdminFormString(formData, 'slug').trim();
  const opensRaw = readAdminFormString(formData, 'registrationOpensAt');
  const closesRaw = readAdminFormString(formData, 'registrationClosesAt');
  const hoursRaw = readAdminFormString(formData, 'claimWindowHours');
  const values = {
    registrationOpensAt: opensRaw,
    registrationClosesAt: closesRaw,
    claimWindowHours: hoursRaw,
  };

  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'ballot.admin' }),
  ]);
  const viewer = await readActionViewer();
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared, values);
  if (checkDemoAdminAction(auth.value, 'createLotteryAction') !== 'ALLOW') {
    return adminAuthError(prev, 'DEMO_READ_ONLY', tShared, values);
  }
  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const parsed = validateCreateFields({ opensRaw, closesRaw, hoursRaw, locale, t });
  if (!parsed.ok) return makeAdminError(prev, parsed.errors, { values });

  const result = await createLottery(db(), viewer, {
    raceDayId,
    registrationOpensAt: parsed.opensAt,
    registrationClosesAt: parsed.closesAt,
    claimWindowHours: parsed.claimHours,
  });
  if (!result.ok) {
    if (isAdminAuthError(result.error)) {
      return adminAuthError(prev, result.error, tShared, values);
    }
    return makeAdminError(prev, [{ message: t(`errors.${result.error}`) }], { values });
  }

  revalidatePublicBallot(locale, slug, result.value.lotteryId);
  return makeAdminSuccess(prev, t('createSuccess'));
}

export async function drawLotteryAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const slug = readAdminFormString(formData, 'slug').trim();
  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'ballot.admin' }),
  ]);

  const viewer = await readActionViewer();
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared);
  const lotteryId = parsePositiveInt(readAdminFormString(formData, 'lotteryId'));
  if (readAdminFormString(formData, 'confirmDraw') !== '1') {
    return makeAdminError(prev, [{ message: t('errors.CONFIRM_REQUIRED') }]);
  }

  const result = await drawLottery(db(), viewer, lotteryId, {
    onGeneralSaleOpened: (tdb, input) =>
      enqueueRaceAlertFanout(tdb, {
        event: 'on_sale',
        raceDayId: input.raceDayId,
        version: input.version,
        dedupeSuffix: input.dedupeSuffix,
        actorIsDemo: input.actorIsDemo,
      }),
  });
  if (!result.ok) {
    if (isAdminAuthError(result.error)) {
      return adminAuthError(prev, result.error, tShared);
    }
    return makeAdminError(prev, [{ message: t(`errors.${result.error}`) }]);
  }

  revalidatePublicBallot(locale, slug, result.value.lotteryId);
  return makeAdminSuccess(
    prev,
    t('drawSuccess', {
      winners: result.value.winnersCount,
      losers: result.value.losersCount,
      expired: result.value.expiredImmediatelyCount,
    }),
  );
}
