'use client';

import NextLink from 'next/link';
import { Suspense, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname } from '@/i18n/navigation';
import { routing, type Locale } from '@/i18n/routing';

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

const labelKeys: Record<Locale, 'switchToEn' | 'switchToJa' | 'switchToVi'> = {
  en: 'switchToEn',
  ja: 'switchToJa',
  vi: 'switchToVi',
};

function getVariantClasses(variant: 'header' | 'drawer'): string {
  if (variant === 'drawer') {
    return 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-white/75 px-3 py-2 text-sm font-semibold text-white hover:bg-pick hover:text-ink focus-visible:outline-pick';
  }

  return 'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-[10px] border border-white/75 px-3 py-2 text-sm font-semibold text-white hover:bg-pick hover:text-ink focus-visible:outline-pick';
}

function LocaleSwitchLinks({
  pathname,
  targets,
  labels,
  ariaLabel,
  variant,
}: {
  pathname: string;
  targets: Locale[];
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
  const linkClass = getVariantClasses(variant);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={
        variant === 'drawer'
          ? 'flex flex-wrap gap-2 pt-3'
          : 'flex shrink-0 items-center gap-2'
      }
    >
      {targets.map((targetLocale) => (
        <NextLink
          key={targetLocale}
          href={buildLocaleHref(targetLocale, pathname, query, hash)}
          hrefLang={targetLocale}
          lang={targetLocale}
          className={linkClass}
        >
          {labels[targetLocale]}
        </NextLink>
      ))}
    </div>
  );
}

export function LocaleSwitch({
  variant = 'header',
}: {
  variant?: 'header' | 'drawer';
}) {
  const locale = useLocale();
  const pathname = usePathname();
  const t = useTranslations('nav');
  const targets = routing.locales.filter((candidate) => candidate !== locale);
  const labels: Record<Locale, string> = {
    en: t(labelKeys.en),
    ja: t(labelKeys.ja),
    vi: t(labelKeys.vi),
  };
  const ariaLabel = t('languageAria');
  const linkClass = getVariantClasses(variant);

  return (
    <Suspense
      fallback={
        <div
          role="group"
          aria-label={ariaLabel}
          className={
            variant === 'drawer'
              ? 'flex flex-wrap gap-2 pt-3'
              : 'flex shrink-0 items-center gap-2'
          }
        >
          {targets.map((targetLocale) => (
            <NextLink
              key={targetLocale}
              href={buildLocaleHref(targetLocale, pathname, '', '')}
              hrefLang={targetLocale}
              lang={targetLocale}
              className={linkClass}
            >
              {labels[targetLocale]}
            </NextLink>
          ))}
        </div>
      }
    >
      <LocaleSwitchLinks
        pathname={pathname}
        targets={targets}
        labels={labels}
        ariaLabel={ariaLabel}
        variant={variant}
      />
    </Suspense>
  );
}
