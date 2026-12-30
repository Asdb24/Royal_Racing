'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { holdPackageSeats, type HoldPackageError } from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import type { PackageHoldFormState } from './action-types';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  return typeof raw === 'string' && hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
}

function readSeatIds(formData: FormData): number[] {
  const tokens = [...formData.getAll('seatId'), ...formData.getAll('seatIds')]
    .flatMap((v) => String(v).split(','))
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(tokens.map((s) => Number(s)).filter((n) => Number.isInteger(n) && n > 0))];
}

function buildErrorState(
  prev: PackageHoldFormState,
  error: HoldPackageError | { code: 'UNAUTHENTICATED' },
  selectedSeatIds: number[],
): PackageHoldFormState {
  return {
    attemptId: prev.attemptId + 1,
    status: 'error',
    errorCode: error.code,
    selectedSeatIds,
    waitlistStandIds: error.code === 'WAITLIST_ACTIVE' ? error.standIds : [],
    conflicts: error.code === 'SEATS_TAKEN' ? error.conflicts : [],
    limitError:
      error.code === 'LIMIT_EXCEEDED'
        ? { raceDayId: error.raceDayId, limit: error.limit, have: error.have }
        : null,
    errorRaceDayId:
      error.code === 'BALLOT_ONLY' || error.code === 'SALES_CLOSED' ? error.raceDayId : null,
  };
}

export async function holdPackageSeatsFormAction(
  prev: PackageHoldFormState,
  formData: FormData,
): Promise<PackageHoldFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const packageId = Number(formData.get('packageId'));
  const slug = String(formData.get('slug') ?? '').trim();
  const seatIds = readSeatIds(formData);
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    return buildErrorState(prev, { code: 'UNAUTHENTICATED' }, seatIds);
  }
  if (!Number.isInteger(packageId) || packageId <= 0 || seatIds.length === 0) {
    return buildErrorState(prev, { code: 'INVALID_SELECTION' }, seatIds);
  }
  const res = await holdPackageSeats(database, {
    userId: viewer.id,
    packageId,
    seatIds,
    locale,
  });
  if (!res.ok) {
    return buildErrorState(prev, res.error, seatIds);
  }
  revalidatePath(localizedPath(locale, '/packages'));
  if (slug) revalidatePath(localizedPath(locale, `/packages/${slug}`));
  redirect(localizedPath(locale, `/checkout/${res.value.code}`));
}
