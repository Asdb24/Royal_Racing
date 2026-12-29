'use client';

import NextLink from 'next/link';
import { Suspense, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';

const ACCOUNT_AUTH_PATHS = new Set([
  '/sign-in',
  '/sign-up',
  '/verify',
  '/forgot',
  '/reset',
]);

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

function buildSignInHref(
  locale: Locale,
  pathname: string,
  query: string,
  hash: string,
): string {
  const base = localizedPath(locale, '/sign-in');
  const cleanPath = pathname || '/';
  if (ACCOUNT_AUTH_PATHS.has(cleanPath)) {
    return base;
  }
  if (cleanPath === '/' && !query && !hash) {
    return base;
  }
  const fullTarget = `${localizedPath(locale, cleanPath)}${query ? `?${query}` : ''}${hash}`;
  return `${base}?next=${encodeURIComponent(fullTarget)}`;
}

function linkClasses(active: boolean, variant: 'header' | 'drawer'): string {
  if (variant === 'drawer') {
    const base =
      'inline-flex min-h-[44px] w-fit items-center rounded-[6px] border px-4 text-base font-medium whitespace-nowrap';
    return active
      ? `${base} border-ink bg-ink text-paper`
      : `${base} border-ink bg-transparent text-ink hover:bg-mist`;
  }
  const base =
    'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border px-3.5 text-base font-medium whitespace-nowrap';
  return active
    ? `${base} border-ink bg-ink text-paper`
    : `${base} border-ink bg-transparent text-ink hover:bg-mist`;
}

function SignInLinkBody({
  signedIn,
  signInLabel,
  accountLabel,
  pathname,
  query,
  hash,
  variant,
}: {
  signedIn: boolean;
  signInLabel: string;
  accountLabel: string;
  pathname: string;
  query: string;
  hash: string;
  variant: 'header' | 'drawer';
}) {
  const locale = useLocale() as Locale;
  if (signedIn) {
    const active = pathname === '/account' || pathname.startsWith('/account/');
    return (
      <Link
        href="/account"
        aria-current={active ? 'page' : undefined}
        className={linkClasses(active, variant)}
      >
        {accountLabel}
      </Link>
    );
  }
  const active = pathname === '/sign-in';
  return (
    <NextLink
      href={buildSignInHref(locale, pathname, query, hash)}
      aria-current={active ? 'page' : undefined}
      className={linkClasses(active, variant)}
    >
      {signInLabel}
    </NextLink>
  );
}

function AccountHeaderLinkClient(props: {
  signedIn: boolean;
  signInLabel: string;
  accountLabel: string;
  pathname: string;
  variant: 'header' | 'drawer';
}) {
  const searchParams = useSearchParams();
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getHashServerSnapshot,
  );
  return (
    <SignInLinkBody
      {...props}
      query={searchParams.toString()}
      hash={hash}
    />
  );
}

export function AccountHeaderLink({
  signedIn,
  signInLabel,
  accountLabel,
  initialPathname = '/',
  initialSearch = '',
  variant = 'header',
}: {
  signedIn: boolean;
  signInLabel: string;
  accountLabel: string;
  initialPathname?: string;
  initialSearch?: string;
  variant?: 'header' | 'drawer';
}) {
  const clientPathname = usePathname();
  const pathname = clientPathname || initialPathname;

  return (
    <Suspense
      fallback={
        <SignInLinkBody
          signedIn={signedIn}
          signInLabel={signInLabel}
          accountLabel={accountLabel}
          pathname={pathname}
          query={initialSearch}
          hash=""
          variant={variant}
        />
      }
    >
      <AccountHeaderLinkClient
        signedIn={signedIn}
        signInLabel={signInLabel}
        accountLabel={accountLabel}
        pathname={pathname}
        variant={variant}
      />
    </Suspense>
  );
}
