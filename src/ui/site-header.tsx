import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { HeaderNav, MobileMenu, type NavItem } from '@/ui/header-nav';
import { LocaleSwitch } from '@/ui/locale-switch';
import { Logo } from '@/ui/logo';

export async function SiteHeader() {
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
      <div className="mx-auto flex min-h-[84px] w-[min(1240px,100%-36px)] flex-wrap items-center gap-x-3 gap-y-2 py-3 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:flex-nowrap min-[900px]:gap-x-5 lg:gap-x-8">
        <Link
          href="/"
          transitionTypes={['nav-back']}
          className="inline-flex min-h-[44px] min-w-0 shrink items-center gap-2.5 text-[1.2rem] font-semibold tracking-[-0.01em] text-ink no-underline min-[360px]:shrink-0 min-[360px]:whitespace-nowrap"
        >
          <Logo size={27} decorative className="shrink-0" />
          <span>{t('brand')}</span>
        </Link>

        <HeaderNav items={items} mainAria={t('mainAria')} />

        <div className="hidden min-[900px]:flex min-[900px]:shrink-0 min-[900px]:items-center">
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
    </header>
  );
}
