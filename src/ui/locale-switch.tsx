'use client';

import NextLink from 'next/link';
import { Suspense, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { markLocaleSwitchIntent } from '@/ui/scroll-memory';
import {
  getUrlHashServerSnapshot,
  getUrlHashSnapshot,
  subscribeUrlHash,
} from '@/ui/url-hash';

function buildLocaleHref(
  targetLocale: Locale,
  pathname: string,
  query: string,
  hash: string,
): string {
  const path = localizedPath(targetLocale, pathname);
  return `${path}${query ? `?${query}` : ''}${hash}`;
}

function isPlainClick(event: React.MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function recordLocaleSwitch(targetPath: string): void {
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const ratio = maxScroll > 0 ? window.scrollY / maxScroll : 0;
  markLocaleSwitchIntent(targetPath, window.scrollY, ratio);
}

const LOCALE_LABEL_KEY: Record<Locale, 'switchToEn' | 'switchToJa' | 'switchToVi'> = {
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
  onNavigate,
}: {
  pathname: string;
  query: string;
  hash: string;
  currentLocale: string;
  labels: Record<Locale, string>;
  ariaLabel: string;
  variant: 'header' | 'drawer';
  onNavigate?: (url: string) => void;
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
        const targetPath = buildLocaleHref(targetLocale, pathname, query, '');
        return (
          <NextLink
            key={targetLocale}
            href={buildLocaleHref(targetLocale, pathname, query, hash)}
            hrefLang={targetLocale}
            lang={targetLocale}
            scroll={false}
            aria-current={isCurrent ? 'page' : undefined}
            transitionTypes={isCurrent ? undefined : ['locale-switch']}
            onClick={
              isCurrent
                ? undefined
                : (event) => {
                    if (!isPlainClick(event)) return;
                    const liveHash = window.location.hash;
                    recordLocaleSwitch(targetPath);
                    if (liveHash !== hash && onNavigate) {
                      event.preventDefault();
                      onNavigate(`${targetPath}${liveHash}`);
                    }
                  }
            }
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
  const router = useRouter();
  const searchParams = useSearchParams();
  const hash = useSyncExternalStore(
    subscribeUrlHash,
    getUrlHashSnapshot,
    getUrlHashServerSnapshot,
  );

  return (
    <LocaleSwitchList
      pathname={pathname}
      query={searchParams.toString()}
      hash={hash}
      currentLocale={currentLocale}
      labels={labels}
      ariaLabel={ariaLabel}
      variant={variant}
      onNavigate={(url) => router.push(url, { scroll: false })}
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
  const labels = Object.fromEntries(
    routing.locales.map((code) => [code, t(LOCALE_LABEL_KEY[code])]),
  ) as Record<Locale, string>;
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
