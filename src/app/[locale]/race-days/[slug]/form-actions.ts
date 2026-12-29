'use server';

import { redirect } from 'next/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { holdGeneralAction, holdSeatsAction } from './actions';

function parseLocale(raw: FormDataEntryValue | null): Locale {
  return raw === 'ja' || raw === 'vi' ? raw : 'en';
}

function parseStand(raw: FormDataEntryValue | null): string {
  const str = typeof raw === 'string' ? raw : 'main';
  return str === 'bend' || str === 'main' || str === 'finish' || str === 'standing' ? str : 'main';
}

function parsePositiveInt(raw: FormDataEntryValue | null): number {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(str)) return Number.NaN;
  return Number.parseInt(str, 10);
}

export async function holdSeatsFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const stand = parseStand(formData.get('stand'));
  const raceDayId = parsePositiveInt(formData.get('raceDayId'));
  const seatIds = formData
    .getAll('seatId')
    .map((v) => parsePositiveInt(v))
    .filter((n) => Number.isInteger(n) && n >= 1);

  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const returnPath = `${baseDayPath}?stand=${stand}${seatIds.length > 0 ? `&seats=${seatIds.join(',')}` : ''}`;
  const result = await holdSeatsAction({ raceDayId, seatIds, locale });
  if (result.ok) {
    redirect(`${baseDayPath}?stand=${stand}&held=1`);
  }
  if (result.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(returnPath)}`);
  }
  if (result.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  const extra =
    result.error.code === 'SEATS_TAKEN'
      ? `&taken=${result.error.seatIds.join(',')}`
      : '';
  redirect(`${baseDayPath}?stand=${stand}&holdError=${result.error.code}${extra}`);
}

export async function holdGeneralFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const raceDayId = parsePositiveInt(formData.get('raceDayId'));
  const standId = parsePositiveInt(formData.get('standId'));
  const count = parsePositiveInt(formData.get('count'));

  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const returnPath = `${baseDayPath}?stand=standing`;
  const result = await holdGeneralAction({ raceDayId, standId, count, locale });
  if (result.ok) {
    redirect(`${baseDayPath}?stand=standing&held=1`);
  }
  if (result.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(returnPath)}`);
  }
  if (result.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  redirect(`${baseDayPath}?stand=standing&holdError=${result.error.code}`);
}
