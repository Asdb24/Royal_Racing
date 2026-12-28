'use client';

import NextLink from 'next/link';
import { Suspense, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname } from '@/i18n/navigation';
import { routing, type Locale } from '@/i18n/routing';

export const LOCALE_SWITCH_FLAG = 'rr_locale_switch';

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

function buildLocaleHref(
  targetLocale: Locale,
  pathname: string,
  query: string,
  hash: string,
): string {
  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const localizedPath =
    targetLocale === routing.defaultLocale
      ? normalizedPath
      : `/${targetLocale}${normalizedPath === '/' ? '' : normalizedPath}`;
  return `${localizedPath}${query ? `?${query}` : ''}${hash}`;
}

function markLocaleSwitch(): void {
  try {
    window.sessionStorage.setItem(LOCALE_SWITCH_FLAG, '1');
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }
}

const labelKeys: Record<Locale, 'switchToEn' | 'switchToJa' | 'switchToVi'> = {
  en: 'switchToEn',
  ja: 'switchToJa',
  vi: 'switchToVi',
};

function getItemClasses(active: boolean, variant: 'header' | 'drawer'): string {
  const layout =
    variant === 'drawer'
      ? 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center border-t-2 border-b-2 border-t-transparent px-2.5 text-base whitespace-nowrap'
      : 'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center border-t-2 border-b-2 border-t-transparent px-2 text-base whitespace-nowrap';

  const motion =
    'transition-[border-color,color] duration-[var(--motion-fast)] ease-[var(--ease-rail)]';

  if (active) {
    return `${layout} ${motion} border-b-ink font-semibold text-ink`;
  }

  return `${layout} ${motion} border-b-transparent font-normal text-ink hover:border-b-field`;
}

function LocaleSwitchList({
  pathname,
  query,
  hash,
  currentLocale,
  labels,
  ariaLabel,
  variant,
}: {
  pathname: string;
  query: string;
  hash: string;
  currentLocale: string;
  labels: Record<Locale, string>;
  ariaLabel: string;
  variant: 'header' | 'drawer';
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={
        variant === 'drawer'
          ? 'flex flex-wrap items-center gap-1 pt-2'
          : 'flex shrink-0 items-center gap-1'
      }
    >
      {routing.locales.map((targetLocale) => {
        const isCurrent = targetLocale === currentLocale;
        return (
          <NextLink
            key={targetLocale}
            href={buildLocaleHref(targetLocale, pathname, query, hash)}
            hrefLang={targetLocale}
            lang={targetLocale}
            aria-current={isCurrent ? 'page' : undefined}
            transitionTypes={isCurrent ? undefined : ['locale-switch']}
            onClick={isCurrent ? undefined : markLocaleSwitch}
            className={getItemClasses(isCurrent, variant)}
          >
            {labels[targetLocale]}
          </NextLink>
        );
      })}
    </div>
  );
}

function LocaleSwitchClient({
  pathname,
  currentLocale,
  labels,
  ariaLabel,
  variant,
}: {
  pathname: string;
  currentLocale: string;
  labels: Record<Locale, string>;
  ariaLabel: string;
  variant: 'header' | 'drawer';
}) {
  const searchParams = useSearchParams();
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getHashServerSnapshot,
  );
  const query = searchParams.toString();

  return (
    <LocaleSwitchList
      pathname={pathname}
      query={query}
      hash={hash}
      currentLocale={currentLocale}
      labels={labels}
      ariaLabel={ariaLabel}
      variant={variant}
    />
  );
}

export function LocaleSwitch({
  variant = 'header',
  initialPathname = '/',
  initialSearch = '',
}: {
  variant?: 'header' | 'drawer';
  initialPathname?: string;
  initialSearch?: string;
}) {
  const locale = useLocale();
  const clientPathname = usePathname();
  const pathname = clientPathname || initialPathname;
  const t = useTranslations('nav');
  const labels: Record<Locale, string> = {
    en: t(labelKeys.en),
    ja: t(labelKeys.ja),
    vi: t(labelKeys.vi),
  };
  const ariaLabel = t('languageAria');

  return (
    <Suspense
      fallback={
        <LocaleSwitchList
          pathname={pathname}
          query={initialSearch}
          hash=""
          currentLocale={locale}
          labels={labels}
          ariaLabel={ariaLabel}
          variant={variant}
        />
      }
    >
      <LocaleSwitchClient
        pathname={pathname}
        currentLocale={locale}
        labels={labels}
        ariaLabel={ariaLabel}
        variant={variant}
      />
    </Suspense>
  );
}
