import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { loadPublicBookingLimits } from '@/lib/page-data';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { PageTransition } from '@/ui/page-transition';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'help' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/help',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function HelpPage() {
  const [t, limits] = await Promise.all([
    getTranslations('help'),
    loadPublicBookingLimits(),
  ]);

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-12 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-16">
        <div className="rr-prose">
          <h1
            tabIndex={-1}
            className="text-[clamp(2.1rem,4vw,3.4rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-4 text-[1.1rem] text-muted">{t('intro')}</p>

          <section aria-labelledby="help-steps" className="mt-12 border-t border-rule pt-8">
            <h2 id="help-steps" className="text-[1.4rem] font-semibold text-ink">
              {t('stepsHeading')}
            </h2>
            <p className="mt-3 text-ink">{t('stepsBody', { minutes: limits.holdMinutes })}</p>
          </section>

          <Reveal variant="draw" className="mt-10 border-t border-rule">
            <span className="block" />
          </Reveal>
          <Reveal as="section" variant="rise" aria-labelledby="help-display" className="pt-8">
            <h2 id="help-display" className="text-[1.4rem] font-semibold text-ink">
              {t('displayHeading')}
            </h2>
            <p className="mt-3 text-ink">{t('displayBody')}</p>
          </Reveal>

          <Reveal variant="draw" className="mt-10 border-t border-rule">
            <span className="block" />
          </Reveal>
          <Reveal as="section" variant="rise" aria-labelledby="help-keyboard" className="pt-8">
            <h2 id="help-keyboard" className="text-[1.4rem] font-semibold text-ink">
              {t('keyboardHeading')}
            </h2>
            <p className="mt-3 text-ink">{t('keyboardBody')}</p>
          </Reveal>

          <Reveal variant="draw" className="mt-10 border-t border-rule">
            <span className="block" />
          </Reveal>
          <Reveal as="section" variant="rise" aria-labelledby="help-demo" className="pt-8">
            <h2 id="help-demo" className="text-[1.4rem] font-semibold text-ink">
              {t('demoHeading')}
            </h2>
            <p className="mt-3 text-ink">{t('demoBody')}</p>
          </Reveal>

          <Reveal variant="draw" className="mt-10 border-t border-rule">
            <span className="block" />
          </Reveal>
          <Reveal as="section" variant="rise" aria-labelledby="help-links" className="pt-8">
            <h2 id="help-links" className="text-[1.4rem] font-semibold text-ink">
              {t('linksHeading')}
            </h2>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href="/glossary"
                transitionTypes={['nav-back']}
                className={buttonClasses('quiet')}
              >
                {t('glossaryLink')}
              </Link>
              <Link
                href="/accessibility"
                transitionTypes={['nav-back']}
                className={buttonClasses('quiet')}
              >
                {t('accessibilityLink')}
              </Link>
              <Link
                href="/"
                transitionTypes={['nav-back']}
                className={buttonClasses('quiet')}
              >
                {t('backHome')}
              </Link>
            </div>
          </Reveal>
        </div>
      </div>
    </PageTransition>
  );
}
