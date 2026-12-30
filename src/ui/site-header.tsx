import { cookies, headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { isDemoMode } from '@/env';
import { Link } from '@/i18n/navigation';
import { AccountHeaderLink } from '@/ui/account/account-header-link';
import { HeaderNav, MobileMenu, type NavItem } from '@/ui/header-nav';
import { LocaleSwitch } from '@/ui/locale-switch';
import { Logo } from '@/ui/logo';
import { StickyHeader } from '@/ui/sticky-header';

async function resolveSignedIn(headerList: Headers): Promise<boolean> {
  const cookieStore = await cookies();
  const hasSessionCookie = Boolean(
    cookieStore.get('better-auth.session_token')?.value ||
      cookieStore.get('__Secure-better-auth.session_token')?.value,
  );
  if (!hasSessionCookie) return false;
  try {
    const [{ db }, { getViewer }] = await Promise.all([
      import('@/db/client'),
      import('@/modules/identity'),
    ]);
    return (await getViewer(db(), headerList)) !== null;
  } catch {
    return false;
  }
}

export async function SiteHeader({ skipLabel }: { skipLabel: string }) {
  const [t, headerList] = await Promise.all([
    getTranslations('nav'),
    headers(),
  ]);
  const signedIn = await resolveSignedIn(headerList);

  const initialPathname = headerList.get('x-rr-pathname') || '/';
  const initialSearch = headerList.get('x-rr-search') || '';

  const items: NavItem[] = [
    { href: '/season', label: t('raceDays'), order: 0 },
    { href: '/venues', label: t('racecourses'), order: 1 },
    { href: '/horses', label: t('horses'), order: 2 },
    { href: '/jockeys', label: t('jockeys'), order: 3 },
    { href: '/help', label: t('help'), order: 4 },
    ...(isDemoMode() ? [{ href: '/demo' as const, label: t('tryDemo'), order: 5 }] : []),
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
            className="rr-header-logo inline-flex min-h-[44px] min-w-0 shrink items-center gap-1.5 overflow-hidden text-[0.98rem] font-semibold tracking-[-0.01em] whitespace-nowrap text-ink no-underline min-[480px]:shrink-0 min-[480px]:gap-2.5 min-[480px]:text-[1.2rem]"
          >
            <Logo size={22} decorative className="shrink-0 min-[480px]:hidden" />
            <Logo size={27} decorative className="hidden shrink-0 min-[480px]:block" />
            <span className="truncate">{t('brand')}</span>
          </Link>

          <HeaderNav items={items} mainAria={t('mainAria')} />

          <div className="rr-header-actions">
            <div className="rr-header-account">
              <AccountHeaderLink
                signedIn={signedIn}
                signInLabel={t('signIn')}
                accountLabel={t('account')}
                initialPathname={initialPathname}
                initialSearch={initialSearch}
                variant="header"
              />
            </div>
            <LocaleSwitch
              initialPathname={initialPathname}
              initialSearch={initialSearch}
            />
          </div>

          <MobileMenu
            items={items}
            menuLabel={t('mobileMenu')}
            mainAria={t('mainAria')}
            account={
              <AccountHeaderLink
                signedIn={signedIn}
                signInLabel={t('signIn')}
                accountLabel={t('account')}
                initialPathname={initialPathname}
                initialSearch={initialSearch}
                variant="drawer"
              />
            }
          />
        </div>
      </div>
    </StickyHeader>
  );
}
