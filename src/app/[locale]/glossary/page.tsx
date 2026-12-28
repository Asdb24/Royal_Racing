import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { PageTransition } from '@/ui/page-transition';

const ITEM_KEYS = [
  'furlong',
  'graded',
  'listed',
  'handicap',
  'surfaces',
  'direction',
  'seating',
  'draw',
  'photoFinish',
] as const;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'glossary' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/glossary',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function GlossaryPage() {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations('glossary'),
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
        </div>

        <dl className="mt-12 border-b border-rule">
          {ITEM_KEYS.map((key) => {
            const term = t(`items.${key}.term`);
            const note = t(`items.${key}.note`);
            const definition = t(`items.${key}.definition`);

            return (
              <div
                key={key}
                className="grid grid-cols-1 gap-2 border-t border-rule py-6 min-[900px]:grid-cols-[minmax(0,320px)_1fr] min-[900px]:gap-10"
              >
                <dt className="text-[1.2rem] font-semibold text-ink">
                  {locale === 'ja' ? (
                    <ruby className="[ruby-align:center]">
                      {term}
                      <rp>（</rp>
                      <rt className="text-[0.7rem] font-normal tracking-normal text-muted">
                        {note}
                      </rt>
                      <rp>）</rp>
                    </ruby>
                  ) : (
                    <>
                      <span>{term}</span>
                      <span className="mt-0.5 block text-sm font-normal text-muted">
                        {note}
                      </span>
                    </>
                  )}
                </dt>
                <dd className="rr-prose text-ink">{definition}</dd>
              </div>
            );
          })}
        </dl>

        <p className="mt-10">
          <Link
            href="/"
            transitionTypes={['nav-back']}
            className={buttonClasses('quiet')}
          >
            {t('backHome')}
          </Link>
        </p>
      </div>
    </PageTransition>
  );
}
