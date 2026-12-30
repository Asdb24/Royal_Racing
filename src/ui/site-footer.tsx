import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { DisplayPrefs } from '@/ui/display-prefs';
import type { DisplayPrefs as DisplayPrefsValue } from '@/ui/display-prefs-cookie';
import { Reveal } from '@/ui/motion';

export async function SiteFooter({
  initialPrefs,
}: {
  initialPrefs: DisplayPrefsValue;
}) {
  const t = await getTranslations('footer');

  return (
    <footer className="mt-12 bg-paper text-ink min-[900px]:mt-28">
      <Reveal variant="draw" className="border-t border-rule">
        <span className="block" />
      </Reveal>
      <div className="mx-auto grid w-[min(1240px,100%-36px)] grid-cols-1 gap-x-[72px] gap-y-10 pt-11 pb-16 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p className="rr-prose text-muted">{t('disclaimer')}</p>
          <nav aria-label={t('linksAria')} className="mt-4 flex flex-wrap gap-x-7 gap-y-1">
            <Link
              href="/#how-to-buy"
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('howToBuy')}
            </Link>
            <Link
              href="/packages"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('bundles')}
            </Link>
            <Link
              href="/ballot"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('ballot')}
            </Link>
            <Link
              href="/resale"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('resale')}
            </Link>
            <Link
              href="/glossary"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('glossary')}
            </Link>
            <Link
              href="/accessibility"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('accessibility')}
            </Link>
            <Link
              href="/help"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-ink underline"
            >
              {t('help')}
            </Link>
          </nav>
        </div>

        <DisplayPrefs initialPrefs={initialPrefs} />
      </div>
    </footer>
  );
}
