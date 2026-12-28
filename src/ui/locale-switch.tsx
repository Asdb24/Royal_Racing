'use client';

import { Suspense, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

const linkClasses =
  'inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border border-white/75 px-2.5 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white hover:text-ink';

function subscribeHash(callback: () => void): () => void {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

function getHashSnapshot(): string {
  return window.location.hash;
}

function getHashServerSnapshot(): string {
  return '';
}

function LocaleSwitchLink({
  targetLocale,
  label,
}: {
  targetLocale: Locale;
  label: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getHashServerSnapshot,
  );
  const query = searchParams.toString();
  const href = `${pathname}${query ? `?${query}` : ''}${hash}`;

  return (
    <Link href={href} locale={targetLocale} lang={targetLocale} className={linkClasses}>
      {label}
    </Link>
  );
}

export function LocaleSwitch() {
  const locale = useLocale();
  const t = useTranslations('nav');
  const targetLocale: Locale = locale === 'vi' ? 'en' : 'vi';
  const label = targetLocale === 'en' ? t('switchToEn') : t('switchToVi');

  return (
    <Suspense
      fallback={
        <Link href="/" locale={targetLocale} lang={targetLocale} className={linkClasses}>
          {label}
        </Link>
      }
    >
      <LocaleSwitchLink targetLocale={targetLocale} label={label} />
    </Suspense>
  );
}
