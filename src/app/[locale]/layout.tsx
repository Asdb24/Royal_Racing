import { ViewTransition } from 'react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { zenKakuGothicNew } from '@/app/fonts';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import {
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
} from '@/ui/display-prefs-cookie';
import { LocaleDocumentSync } from '@/ui/locale-document-sync';
import { MotionRuntime } from '@/ui/motion';
import { RouteAnnouncer } from '@/ui/route-announcer';
import { SiteFooter } from '@/ui/site-footer';
import { SiteHeader } from '@/ui/site-header';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'metadata' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/',
    title: t('title'),
    description: t('description'),
  });
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const [tNav, cookieStore] = await Promise.all([
    getTranslations({ locale, namespace: 'nav' }),
    cookies(),
  ]);

  const prefs = parseDisplayPrefsCookie(cookieStore.get(DISPLAY_PREFS_COOKIE)?.value);

  return (
    <NextIntlClientProvider>
      <LocaleDocumentSync locale={locale} jaFontClass={zenKakuGothicNew.variable} />
      <MotionRuntime />
      <ViewTransition
        enter={{ 'locale-switch': 'locale-switch', default: 'none' }}
        exit={{ 'locale-switch': 'locale-switch', default: 'none' }}
        default="none"
      >
        <div className={`flex min-h-screen flex-col ${zenKakuGothicNew.variable}`}>
          <SiteHeader skipLabel={tNav('skipToContent')} />
          <RouteAnnouncer />
          <main id="main" tabIndex={-1} className="flex-1">
            {children}
          </main>
          <SiteFooter initialPrefs={prefs} />
        </div>
      </ViewTransition>
    </NextIntlClientProvider>
  );
}
