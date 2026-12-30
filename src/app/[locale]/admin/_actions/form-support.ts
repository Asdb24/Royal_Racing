import { MAX_PG_INT4 } from '@/db/int4';
import { revalidatePath } from 'next/cache';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { makeAdminError, type AdminActionState } from './types';

const SAFE_SLUG_RE = /^[a-z0-9-]+$/i;

function parseDigits(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : null;
}

/** A database id or version. 0 stands for "not a valid one", which no row has. */
export function parsePositiveInt(raw: string): number {
  const num = parseDigits(raw);
  return num !== null && num <= MAX_PG_INT4 ? num : 0;
}

/** A count or an amount. -1 stands for "not a valid one", which matches nothing. */
export function parseNonNegativeInt(raw: string): number {
  return parseDigits(raw) ?? -1;
}

export type AdminAuthError = 'UNAUTHENTICATED' | 'FORBIDDEN' | 'DEMO_READ_ONLY';

export function isAdminAuthError(error: unknown): error is AdminAuthError {
  return error === 'UNAUTHENTICATED' || error === 'FORBIDDEN' || error === 'DEMO_READ_ONLY';
}

export function adminAuthError(
  prev: AdminActionState,
  error: AdminAuthError,
  tShared: (key: 'unauthenticated' | 'unauthorized' | 'demoReadOnly') => string,
  values?: Record<string, string>,
): AdminActionState {
  const key =
    error === 'UNAUTHENTICATED'
      ? 'unauthenticated'
      : error === 'DEMO_READ_ONLY'
        ? 'demoReadOnly'
        : 'unauthorized';
  return makeAdminError(prev, [{ message: tShared(key) }], { values });
}

export function revalidateAdminPaths(locale: Locale, paths: readonly string[]): void {
  for (const path of paths) revalidatePath(localizedPath(locale, path));
}

export function revalidateRaceDayPages(locale: Locale, slug: string): void {
  if (!SAFE_SLUG_RE.test(slug)) return;
  revalidateAdminPaths(locale, [`/admin/race-days/${slug}`, `/admin/race-days/${slug}/cancel`]);
}
