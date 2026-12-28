import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { HeaderNav, MobileMenu, type NavItem } from '@/ui/header-nav';
import { LocaleSwitch } from '@/ui/locale-switch';
import { Logo } from '@/ui/logo';
import { StickyHeader } from '@/ui/sticky-header';

export async function SiteHeader({
  skipLabel,
  accountSlot,
}: {
  skipLabel: string;
  accountSlot?: React.ReactNode;
}) {
  const [t, headerList] = await Promise.all([
    getTranslations('nav'),
    headers(),
  ]);

  const initialPathname = headerList.get('x-rr-pathname') || '/';
  const initialSearch = headerList.get('x-rr-search') || '';

  const items: NavItem[] = [
    { href: '/season', label: t('raceDays'), order: 0 },
    { href: '/venues', label: t('racecourses'), order: 1 },
    { href: '/horses', label: t('horses'), order: 2 },
    { href: '/jockeys', label: t('jockeys'), order: 3 },
    { href: '/help', label: t('help'), order: 4 },
  ];

  return (
    <StickyHeader>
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
            className="rr-header-logo inline-flex min-h-[44px] min-w-0 shrink items-center gap-1.5 text-[0.98rem] font-semibold tracking-[-0.01em] whitespace-nowrap text-ink no-underline min-[480px]:shrink-0 min-[480px]:gap-2.5 min-[480px]:text-[1.2rem]"
          >
            <Logo size={22} decorative className="shrink-0 min-[480px]:hidden" />
            <Logo size={27} decorative className="hidden shrink-0 min-[480px]:block" />
            <span>{t('brand')}</span>
          </Link>

          <HeaderNav items={items} mainAria={t('mainAria')} />

          <div className="rr-header-actions rr-desktop-lang">
            <LocaleSwitch
              initialPathname={initialPathname}
              initialSearch={initialSearch}
            />
            {accountSlot ? <div className="rr-account-slot">{accountSlot}</div> : null}
          </div>

          <MobileMenu
            items={items}
            menuLabel={t('mobileMenu')}
            mainAria={t('mainAria')}
          />
        </div>
      </div>
    </StickyHeader>
  );
}
