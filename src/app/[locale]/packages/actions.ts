'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { holdPackageSeats, type HoldPackageError } from '@/modules/booking';
import { getViewer } from '@/modules/identity';

export type HoldPackageActionResult =
  | { ok: true; orderId: number; code: string; expiresAt: string; totalMinor: number; currency: 'USD' | 'JPY' }
  | { ok: false; error: HoldPackageError | { code: 'UNAUTHENTICATED' } };

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

export async function holdPackageSeatsAction(
  packageId: number,
  formData: FormData,
): Promise<HoldPackageActionResult> {
  const locale = resolveLocale(formData.get('locale'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };

  const rawSeatIds = formData
    .getAll('seatIds')
    .flatMap((v) => String(v).split(','))
    .map((s) => s.trim())
    .filter(Boolean);
  const seatIds = rawSeatIds.map((s) => Number(s));
  if (seatIds.length === 0 || seatIds.some((n) => !Number.isInteger(n) || n <= 0)) {
    return { ok: false, error: { code: 'INVALID_SELECTION' } };
  }

  const res = await holdPackageSeats(database, {
    userId: viewer.id,
    packageId,
    seatIds,
    locale,
  });
  if (!res.ok) return { ok: false, error: res.error };

  revalidatePath(localizedPath(locale, '/packages'));
  return {
    ok: true,
    orderId: res.value.orderId,
    code: res.value.code,
    expiresAt: res.value.expiresAt.toISOString(),
    totalMinor: res.value.totalMinor,
    currency: res.value.currency,
  };
}
