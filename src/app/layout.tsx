import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { familjenGrotesk, zenKakuGothicNew } from '@/app/fonts';
import { env } from '@/env';
import { routing } from '@/i18n/routing';
import { readServerDisplayPrefs } from '@/ui/display-prefs-server';
import { LOGO_DRAWN_KEY, TRACK_DRAWN_KEY } from '@/ui/storage-keys';
import './globals.css';

function buildPrePaintRailScript(): string {
  const nonDefault = routing.locales.filter((loc) => loc !== routing.defaultLocale);
  const homePattern =
    nonDefault.length > 0 ? `^\\/(?:(?:${nonDefault.join('|')})\\/?)?$` : '^\\/$';

  return `(function(){var r=document.documentElement;if(r.dataset.motion==='off'||matchMedia('(prefers-reduced-motion:reduce)').matches)return;var s=null;try{s=window.sessionStorage}catch(_){}function g(k){try{return s?s.getItem(k):null}catch(_){return null}}function p(k){try{if(s)s.setItem(k,'1')}catch(_){}}if(g('${LOGO_DRAWN_KEY}')!=='1'){r.dataset.logoDraw='1';p('${LOGO_DRAWN_KEY}')}if(new RegExp('${homePattern}').test(location.pathname)&&g('${TRACK_DRAWN_KEY}')!=='1'){r.dataset.trackDraw='1';p('${TRACK_DRAWN_KEY}')}})();`;
}

const PRE_PAINT_RAIL_SCRIPT = buildPrePaintRailScript();

/** Share images of pages without metadata of their own still need the public address. */
export async function generateMetadata(): Promise<Metadata> {
  // Reading the headers first keeps this out of the build, where SITE_URL is not set.
  await headers();
  return { metadataBase: new URL(env().SITE_URL) };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [headerList, prefs] = await Promise.all([
    headers(),
    readServerDisplayPrefs(),
  ]);
  const requestedLocale = headerList.get('x-rr-locale');
  const locale = hasLocale(routing.locales, requestedLocale)
    ? requestedLocale
    : routing.defaultLocale;
  const nonce = headerList.get('x-nonce') ?? undefined;

  const fontClass =
    locale === 'ja'
      ? `${familjenGrotesk.variable} ${zenKakuGothicNew.variable}`
      : familjenGrotesk.variable;

  return (
    <html
      lang={locale}
      className={fontClass}
      suppressHydrationWarning
      data-size={prefs.size === 'normal' ? undefined : prefs.size}
      data-contrast={prefs.contrast === 'high' ? 'high' : undefined}
      data-motion={prefs.motion === 'off' ? 'off' : undefined}
    >
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: PRE_PAINT_RAIL_SCRIPT }}
        />
      </head>
      <body className="flex min-h-screen flex-col bg-paper text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
