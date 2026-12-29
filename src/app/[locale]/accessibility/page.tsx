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
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: 'accessibility',
  });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/accessibility',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function AccessibilityPage() {
  const [t, limits] = await Promise.all([
    getTranslations('accessibility'),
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

          <section aria-labelledby="verified-heading" className="mt-12 border-t border-rule pt-8">
            <h2 id="verified-heading" className="text-[1.5rem] font-semibold text-ink">
              {t('verifiedHeading')}
            </h2>
            <Reveal as="ul" variant="rise" stagger immediate className="mt-5 list-disc space-y-3 pl-6 text-ink">
              <li>{t('verified1')}</li>
              <li>{t('verified2')}</li>
              <li>{t('verified3')}</li>
              <li>{t('verified4')}</li>
              <li>{t('verified5')}</li>
            </Reveal>
          </section>

          <Reveal variant="draw" className="mt-12 border-t border-rule">
            <span className="block" />
          </Reveal>
          <Reveal as="section" variant="rise" aria-labelledby="limits-heading" className="pt-8">
            <h2 id="limits-heading" className="text-[1.5rem] font-semibold text-ink">
              {t('limitsHeading')}
            </h2>
            <ul className="mt-5 list-disc space-y-3 pl-6 text-ink">
              <li>{t('limit1', { minutes: limits.holdMinutes, extensions: limits.holdExtensions })}</li>
              <li>{t('limit2')}</li>
            </ul>
          </Reveal>

          <p className="mt-12">
            <Link
              href="/"
              transitionTypes={['nav-back']}
              className={buttonClasses('quiet')}
            >
              {t('backHome')}
            </Link>
          </p>
        </div>
      </div>
    </PageTransition>
  );
}
