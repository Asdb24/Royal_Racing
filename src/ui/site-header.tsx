import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { HeaderNav, MobileMenu, type NavItem } from '@/ui/header-nav';
import { LocaleSwitch } from '@/ui/locale-switch';
import { Logo } from '@/ui/logo';

export async function SiteHeader({ skipLabel }: { skipLabel: string }) {
  const [t, headerList] = await Promise.all([
    getTranslations('nav'),
    headers(),
  ]);

  const initialPathname = headerList.get('x-rr-pathname') || '/';
  const initialSearch = headerList.get('x-rr-search') || '';

  const items: NavItem[] = [
    { href: '/', label: t('home'), order: 0 },
    { href: '/glossary', label: t('glossary'), order: 1 },
    { href: '/accessibility', label: t('accessibility'), order: 2 },
    { href: '/help', label: t('help'), order: 3 },
  ];

  return (
    <header className="relative border-b border-rule bg-paper text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-6 focus:z-50 focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-[6px] focus:bg-ink focus:px-5 focus:py-3 focus:font-medium focus:text-paper focus:outline-3 focus:outline-offset-3 focus:outline-ink"
      >
        {skipLabel}
      </a>
      <div className="rr-header-shell">
        <div className="rr-header-bar">
          <Link
            href="/"
            transitionTypes={['nav-back']}
            className="rr-header-logo inline-flex min-h-[44px] min-w-0 shrink items-center gap-2.5 text-[1.2rem] font-semibold tracking-[-0.01em] text-ink no-underline min-[360px]:shrink-0 min-[360px]:whitespace-nowrap"
          >
            <Logo size={27} decorative className="shrink-0" />
            <span>{t('brand')}</span>
          </Link>

          <HeaderNav items={items} mainAria={t('mainAria')} />

          <div className="rr-desktop-lang">
            <LocaleSwitch
              variant="header"
              initialPathname={initialPathname}
              initialSearch={initialSearch}
            />
          </div>

          <MobileMenu
            items={items}
            menuLabel={t('mobileMenu')}
            mainAria={t('mainAria')}
            localeSwitch={
              <LocaleSwitch
                variant="drawer"
                initialPathname={initialPathname}
                initialSearch={initialSearch}
              />
            }
          />
        </div>
      </div>
    </header>
  );
}
