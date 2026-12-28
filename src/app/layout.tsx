import { cookies, headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { familjenGrotesk, zenKakuGothicNew } from '@/app/fonts';
import { routing } from '@/i18n/routing';
import {
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
} from '@/ui/display-prefs-cookie';
import { LOGO_DRAWN_KEY, TRACK_DRAWN_KEY } from '@/ui/storage-keys';
import './globals.css';

function buildPrePaintRailScript(): string {
  const nonDefault = routing.locales.filter((loc) => loc !== routing.defaultLocale);
  const homePattern =
    nonDefault.length > 0 ? `^\\/(?:${nonDefault.join('|')})?\\/?$` : '^\\/$';

  return `(function(){var r=document.documentElement;if(r.dataset.motion==='off'||matchMedia('(prefers-reduced-motion:reduce)').matches)return;try{if(sessionStorage.getItem('${LOGO_DRAWN_KEY}')!=='1'){r.dataset.logoDraw='1';sessionStorage.setItem('${LOGO_DRAWN_KEY}','1')}if(new RegExp('${homePattern}').test(location.pathname)&&sessionStorage.getItem('${TRACK_DRAWN_KEY}')!=='1'){r.dataset.trackDraw='1';sessionStorage.setItem('${TRACK_DRAWN_KEY}','1')}}catch(_){}})();`;
}

const PRE_PAINT_RAIL_SCRIPT = buildPrePaintRailScript();

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [headerList, cookieStore] = await Promise.all([headers(), cookies()]);
  const requestedLocale = headerList.get('x-rr-locale');
  const locale = hasLocale(routing.locales, requestedLocale)
    ? requestedLocale
    : routing.defaultLocale;
  const nonce = headerList.get('x-nonce') ?? undefined;
  const prefs = parseDisplayPrefsCookie(cookieStore.get(DISPLAY_PREFS_COOKIE)?.value);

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
