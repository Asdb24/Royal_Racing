import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { parseRubySegments } from '@/i18n/ruby';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { PageTransition } from '@/ui/page-transition';

const ITEM_KEYS = [
  'furlong',
  'graded',
  'listed',
  'jump',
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

function GlossaryTermText({ term, isJapanese }: { term: string; isJapanese: boolean }) {
  if (!isJapanese) {
    return <span>{term}</span>;
  }

  return (
    <>
      {parseRubySegments(term).map((segment, index) =>
        segment.kind === 'ruby' ? (
          <ruby key={`${segment.base}-${index}`} className="[ruby-align:center]">
            {segment.base}
            <rp>（</rp>
            <rt className="text-[0.7rem] font-normal tracking-normal text-muted">
              {segment.reading}
            </rt>
            <rp>）</rp>
          </ruby>
        ) : (
          <span key={`${segment.text}-${index}`}>{segment.text}</span>
        ),
      )}
    </>
  );
}

export default async function GlossaryPage() {
  const [locale, t] = await Promise.all([
    getLocale(),
    getTranslations('glossary'),
  ]);
  const isJapanese = locale === 'ja';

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
          {ITEM_KEYS.map((key, index) => (
            <Reveal
              key={key}
              id={key}
              variant="rise"
              immediate={index < 4}
              className="grid scroll-mt-6 grid-cols-1 gap-2 border-t border-rule py-6 min-[900px]:grid-cols-[minmax(0,320px)_1fr] min-[900px]:gap-10"
            >
              <dt className="text-[1.2rem] font-semibold text-ink">
                <GlossaryTermText term={t(`items.${key}.term`)} isJapanese={isJapanese} />
                <span className="mt-0.5 block text-[0.92rem] font-normal text-muted">
                  {t(`items.${key}.note`)}
                </span>
              </dt>
              <dd className="rr-prose text-ink">{t(`items.${key}.definition`)}</dd>
            </Reveal>
          ))}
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
