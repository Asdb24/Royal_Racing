import enMessages from '../../../messages/en/waitlist.json';
import jaMessages from '../../../messages/ja/waitlist.json';
import viMessages from '../../../messages/vi/waitlist.json';
import type { Locale } from '@/i18n/routing';
import { formatLabel } from '@/ui/seats/labels';

export type WaitlistMessages = typeof enMessages.waitlist;

const LABEL_MAP: Record<Locale, WaitlistMessages> = {
  en: enMessages.waitlist,
  ja: jaMessages.waitlist,
  vi: viMessages.waitlist,
};

export function getWaitlistLabels(locale: Locale): WaitlistMessages {
  return LABEL_MAP[locale] ?? enMessages.waitlist;
}

export { formatLabel };
