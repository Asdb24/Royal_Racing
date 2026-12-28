import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { LOCALE_SCROLL_KEY, LOCALE_SWITCH_FLAG } from '@/ui/storage-keys';

export { LOCALE_SCROLL_KEY, LOCALE_SWITCH_FLAG };

export const LOCALE_SHORT_CODES: Record<Locale, string> = {
  en: 'EN',
  ja: '日本語',
  vi: 'VI',
};

export const LOCALE_LABEL_KEY: Record<Locale, 'switchToEn' | 'switchToJa' | 'switchToVi'> = {
  en: 'switchToEn',
  ja: 'switchToJa',
  vi: 'switchToVi',
};

export function buildLocaleHref(
  targetLocale: Locale,
  pathname: string,
  query: string,
  hash: string,
): string {
  const path = localizedPath(targetLocale, pathname);
  return `${path}${query ? `?${query}` : ''}${hash}`;
}

export function markLocaleSwitch(event: React.MouseEvent<HTMLAnchorElement>): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  try {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = maxScroll > 0 ? window.scrollY / maxScroll : 0;
    window.sessionStorage.setItem(LOCALE_SWITCH_FLAG, '1');
    window.sessionStorage.setItem(
      LOCALE_SCROLL_KEY,
      JSON.stringify({ scrollY: window.scrollY, ratio }),
    );
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }
}

export interface TriggerRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function computePopoverPosition(
  triggerRect: TriggerRect,
  popoverWidth: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
  gap = 6,
): { top: number; left: number } {
  const effectiveWidth = Math.min(popoverWidth, Math.max(0, viewportWidth - margin * 2));
  const preferredLeft = triggerRect.right - effectiveWidth;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.round(Math.min(maxLeft, Math.max(margin, preferredLeft)));

  const rawTop = triggerRect.bottom + gap;
  const maxTop = Math.max(margin, viewportHeight - margin - 44);
  const top = Math.round(Math.min(maxTop, Math.max(margin, rawTop)));

  return { top, left };
}
