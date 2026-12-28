import { cookies, headers } from 'next/headers';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { buildPageMetadata } from '@/i18n/metadata';
import type { Locale } from '@/i18n/routing';
import { getViewer, type Viewer } from '@/modules/identity';

export function firstParam(value: string | string[] | undefined): string {
  if (typeof value === 'string') return value;
  return '';
}

export async function buildAccountMetadata(
  locale: Locale,
  pathname: string,
  namespace:
    | 'account.signIn'
    | 'account.signUp'
    | 'account.verify'
    | 'account.forgot'
    | 'account.reset'
    | 'account.profile',
): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace });
  return {
    ...buildPageMetadata({
      locale,
      pathname,
      title: t('metaTitle'),
      description: t('metaDescription'),
    }),
    robots: {
      index: false,
      follow: false,
    },
  };
}

export async function hasSessionCookie(): Promise<boolean> {
  const cookieStore = await cookies();
  return Boolean(
    cookieStore.get('better-auth.session_token')?.value ||
      cookieStore.get('__Secure-better-auth.session_token')?.value,
  );
}

export async function getCurrentViewer(): Promise<{
  viewer: Viewer | null;
  hadCookie: boolean;
}> {
  const hadCookie = await hasSessionCookie();
  if (!hadCookie) {
    return { viewer: null, hadCookie: false };
  }
  const headerList = await headers();
  const viewer = await getViewer(db(), headerList);
  return { viewer, hadCookie: true };
}
