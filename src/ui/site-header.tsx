import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { LocaleSwitch } from '@/ui/locale-switch';
import { Logo } from '@/ui/logo';

const NAV_ITEMS = [
  { href: '/season', key: 'season' },
  { href: '/horses', key: 'horses' },
  { href: '/jockeys', key: 'jockeys' },
  { href: '/venues', key: 'venues' },
] as const;

export async function SiteHeader() {
  const t = await getTranslations('nav');

  return (
    <header className="relative border-b-4 border-turf bg-ink text-white">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-4 py-2 sm:px-5 md:px-6 lg:px-10">
        <Link
          href="/"
          className="inline-flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[10px] px-1 text-lg font-bold text-white focus-visible:outline-pick sm:text-xl"
        >
          <Logo size={28} onDark decorative className="shrink-0" />
          <span>{t('brand')}</span>
        </Link>

        <nav
          aria-label={t('mainAria')}
          className="hidden md:flex md:items-center md:gap-2 lg:gap-4"
        >
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-[10px] px-3 font-medium text-white underline-offset-4 hover:bg-pick hover:text-ink focus-visible:outline-pick"
            >
              {t(item.key)}
            </Link>
          ))}
        </nav>

        <div className="hidden md:flex md:shrink-0 md:items-center">
          <LocaleSwitch variant="header" />
        </div>

        <details className="group md:hidden">
          <summary className="flex min-h-[44px] min-w-[44px] cursor-pointer list-none items-center gap-2 whitespace-nowrap rounded-[10px] border border-white/75 px-3 py-2 text-sm font-semibold text-white hover:bg-pick hover:text-ink focus-visible:outline-pick group-open:bg-pick group-open:text-ink [&::-webkit-details-marker]:hidden">
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
            <span>{t('mobileMenu')}</span>
          </summary>

          <nav
            aria-label={t('mainAria')}
            className="absolute inset-x-0 top-full z-40 border-b-4 border-t border-b-turf border-t-white/25 bg-ink px-4 py-3"
          >
            <div className="flex flex-col gap-1 border-b border-white/25 pb-3">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex min-h-[44px] items-center rounded-[10px] px-3 py-2 font-medium text-white hover:bg-pick hover:text-ink focus-visible:outline-pick"
                >
                  {t(item.key)}
                </Link>
              ))}
            </div>
            <LocaleSwitch variant="drawer" />
          </nav>
        </details>
      </div>
    </header>
  );
}
