import type { Metadata } from 'next';
import { Familjen_Grotesk, Zen_Kaku_Gothic_New } from 'next/font/google';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import {
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
} from '@/ui/display-prefs-cookie';
import { RouteAnnouncer } from '@/ui/route-announcer';
import { SiteFooter } from '@/ui/site-footer';
import { SiteHeader } from '@/ui/site-header';
import '../globals.css';

const familjenGrotesk = Familjen_Grotesk({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-familjen-grotesk',
});

const zenKakuGothicNew = Zen_Kaku_Gothic_New({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  preload: false,
  variable: '--font-zen-kaku-gothic-new',
});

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
  const fontClass =
    locale === 'ja'
      ? `${familjenGrotesk.variable} ${zenKakuGothicNew.variable}`
      : familjenGrotesk.variable;

  return (
    <html
      lang={locale}
      className={fontClass}
      data-size={prefs.size === 'normal' ? undefined : prefs.size}
      data-contrast={prefs.contrast === 'high' ? 'high' : undefined}
      data-motion={prefs.motion === 'off' ? 'off' : undefined}
    >
      <body className="flex min-h-screen flex-col bg-paper text-ink antialiased">
        <NextIntlClientProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-6 focus:z-50 focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-[6px] focus:bg-ink focus:px-5 focus:py-3 focus:font-medium focus:text-paper focus:outline-3 focus:outline-offset-3 focus:outline-ink"
          >
            {tNav('skipToContent')}
          </a>
          <SiteHeader />
          <RouteAnnouncer />
          <main id="main" tabIndex={-1} className="flex-1">
            {children}
          </main>
          <SiteFooter initialPrefs={prefs} />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
