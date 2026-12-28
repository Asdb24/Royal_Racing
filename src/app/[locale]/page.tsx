import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { PageTransition } from '@/ui/page-transition';
import { TrackHeroArt } from '@/ui/track-hero';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'metadata' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/',
    title: t('title'),
    description: t('description'),
  });
}

export default async function HomePage() {
  const t = await getTranslations('home');

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] min-[900px]:w-[min(1240px,100%-48px)]">
        <section className="rr-track-hero mt-8 min-[900px]:mt-10">
          <div className="rr-track-hero-inner relative flex flex-col-reverse gap-8 min-[900px]:flex-col">
            <div className="-mx-[18px] flex h-[250px] items-end justify-end overflow-hidden min-[900px]:mx-0 min-[900px]:block min-[900px]:h-auto">
              <div className="relative w-[880px] max-w-none shrink-0 translate-x-[40px] min-[900px]:w-full min-[900px]:translate-x-0">
                <TrackHeroArt />
              </div>
            </div>

            <div className="rr-track-hero-copy flex flex-col items-start text-left">
              <h1
                tabIndex={-1}
                className="text-[clamp(2.4rem,5vw,4.1rem)] font-semibold text-ink"
              >
                {t('heroTitle')}
              </h1>
              <p className="rr-prose mt-3.5 mb-6 text-[1.1rem] leading-[1.55] text-ink">
                {t('heroSubtitle')}
              </p>
              <a
                href="#how-to-buy"
                className={`${buttonClasses('primary')} w-full min-[900px]:w-auto`}
              >
                {t('heroCta')}
              </a>
            </div>
          </div>
        </section>

        <p className="rr-prose mt-6 text-muted">
          {t('demoNote')}
        </p>

        <section
          id="how-to-buy"
          tabIndex={-1}
          aria-labelledby="how-to-buy-heading"
          className="pt-20 min-[900px]:pt-28"
        >
          <h2
            id="how-to-buy-heading"
            className="text-[clamp(2rem,3.6vw,3rem)] font-semibold text-ink"
          >
            {t('howTitle')}
          </h2>

          <ol className="mt-10 grid list-none grid-cols-1 gap-10 p-0 min-[900px]:grid-cols-3 min-[900px]:gap-12">
            {[
              { number: '1', title: t('s1'), body: t('s1b') },
              { number: '2', title: t('s2'), body: t('s2b') },
              { number: '3', title: t('s3'), body: t('s3b') },
            ].map((step) => (
              <li key={step.number}>
                <span
                  aria-hidden="true"
                  className="mb-4 block text-[3.4rem] leading-none font-medium tracking-[-0.04em] text-ink tabular-nums"
                >
                  {step.number}
                </span>
                <h3 className="mb-2 text-[1.3rem] font-semibold text-ink">
                  {step.title}
                </h3>
                <p className="max-w-[36ch] text-muted">{step.body}</p>
              </li>
            ))}
          </ol>

          <p className="mt-10">
            <Link
              href="/glossary"
              transitionTypes={['nav-forward']}
              className={buttonClasses('quiet')}
            >
              {t('glossaryLink')}
            </Link>
          </p>
        </section>
      </div>
    </PageTransition>
  );
}
