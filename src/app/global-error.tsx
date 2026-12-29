'use client';

import en from '../../messages/en/load-error.json';
import ja from '../../messages/ja/load-error.json';
import vi from '../../messages/vi/load-error.json';
import { familjenGrotesk, zenKakuGothicNew } from '@/app/fonts';
import { routing, type Locale } from '@/i18n/routing';
import { Button } from '@/ui/button';
import { usePathname } from 'next/navigation';
import './globals.css';

const COPY: Record<Locale, typeof en> = { en, ja, vi };

/** Replaces the whole document when a layout fails, so it can rely on nothing but the address. */
export default function GlobalError({ retry }: { retry: () => void }) {
  const segment = usePathname()?.split('/')[1];
  const locale = routing.locales.find((item) => item === segment) ?? routing.defaultLocale;
  const { title, body, retry: retryLabel } = COPY[locale].loadError;

  return (
    <html lang={locale} className={`${familjenGrotesk.variable} ${zenKakuGothicNew.variable}`}>
      <body className="min-h-screen bg-paper text-ink antialiased">
        <title>{`${title} | Royal Racing`}</title>
        <main className="mx-auto w-[min(1240px,100%-36px)] py-14">
          <h1 className="text-[1.8rem] font-semibold">{title}</h1>
          <p className="mt-3 text-muted">{body}</p>
          <div className="mt-6">
            <Button type="button" variant="primary" onClick={() => retry()}>
              {retryLabel}
            </Button>
          </div>
        </main>
      </body>
    </html>
  );
}
