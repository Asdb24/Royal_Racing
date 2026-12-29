import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { zenKakuGothicNew } from '@/app/fonts';
import { loadMessages } from '@/i18n/messages';
import { routing } from '@/i18n/routing';
import { readServerDisplayPrefs } from '@/ui/display-prefs-server';
import { LocaleDocumentSync } from '@/ui/locale-document-sync';
import { MotionRuntime } from '@/ui/motion';
import { NotFoundContent } from '@/ui/not-found-content';
import { RouteAnnouncer } from '@/ui/route-announcer';
import { SiteFooter } from '@/ui/site-footer';
import { SiteHeader } from '@/ui/site-header';

export async function generateMetadata(): Promise<Metadata> {
  const headerList = await headers();
  const requestedLocale = headerList.get('x-rr-locale');
  const locale = hasLocale(routing.locales, requestedLocale)
    ? requestedLocale
    : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'notFound' });

  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function GlobalNotFoundPage() {
  const [headerList, prefs] = await Promise.all([
    headers(),
    readServerDisplayPrefs(),
  ]);
  const requestedLocale = headerList.get('x-rr-locale');
  const locale = hasLocale(routing.locales, requestedLocale)
    ? requestedLocale
    : routing.defaultLocale;
  setRequestLocale(locale);

  const [messages, tNav] = await Promise.all([
    loadMessages(locale),
    getTranslations({ locale, namespace: 'nav' }),
  ]);

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LocaleDocumentSync locale={locale} jaFontClass={zenKakuGothicNew.variable} />
      <MotionRuntime />
      <div className={`flex min-h-screen flex-col ${zenKakuGothicNew.variable}`}>
        <SiteHeader skipLabel={tNav('skipToContent')} />
        <RouteAnnouncer />
        <main id="main" tabIndex={-1} className="flex-1">
          <NotFoundContent />
        </main>
        <SiteFooter initialPrefs={prefs} />
      </div>
    </NextIntlClientProvider>
  );
}
