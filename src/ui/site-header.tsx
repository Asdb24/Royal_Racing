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
    <header className="relative bg-turf text-white">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-2 px-4 py-3.5 sm:gap-4 sm:px-5 md:px-6 md:py-4 lg:px-10">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 whitespace-nowrap text-base font-bold text-white sm:gap-2.5 sm:text-xl"
        >
          <Logo size={26} onDark decorative className="shrink-0" />
          <span>{t('brand')}</span>
        </Link>

        <nav
          aria-label={t('mainAria')}
          className="hidden md:flex md:items-center md:gap-5 lg:gap-8"
        >
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="shrink-0 whitespace-nowrap font-medium text-white underline-offset-4 hover:underline"
            >
              {t(item.key)}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <LocaleSwitch />

          <details className="group md:hidden">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-sm font-semibold text-white hover:bg-white hover:text-ink group-open:bg-white group-open:text-ink [&::-webkit-details-marker]:hidden">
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
              className="absolute inset-x-0 top-full z-40 border-b border-t border-white/20 bg-turf px-4 py-3 shadow-lg"
            >
              <div className="flex flex-col gap-1">
                {NAV_ITEMS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="rounded-lg px-3 py-2.5 font-medium text-white hover:bg-ink"
                  >
                    {t(item.key)}
                  </Link>
                ))}
              </div>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
