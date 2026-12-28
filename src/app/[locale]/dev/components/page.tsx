import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { routing, type Locale } from '@/i18n/routing';
import { PageTransition } from '@/ui/page-transition';
import { isDevShowcaseEnabled } from './dev-guard';
import { InteractiveSections } from './sections-interactive';
import { MotionSections } from './sections-motion';
import { VisualSections } from './sections-visual';
import { SHOWCASE_COPY } from './showcase-copy';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  if (!isDevShowcaseEnabled()) {
    notFound();
  }
  const { locale } = await params;
  const resolvedLocale: Locale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const copy = SHOWCASE_COPY[resolvedLocale];

  return {
    title: `${copy.title} | Royal Racing`,
    description: copy.intro,
    robots: { index: false, follow: false },
  };
}

export default async function DevComponentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isDevShowcaseEnabled()) {
    notFound();
  }

  const [localeRaw, resolvedSearchParams] = await Promise.all([
    getLocale(),
    searchParams,
  ]);
  const locale: Locale = hasLocale(routing.locales, localeRaw)
    ? localeRaw
    : routing.defaultLocale;
  const copy = SHOWCASE_COPY[locale];

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-12 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-16">
        <div className="rr-prose">
          <h1
            tabIndex={-1}
            className="text-[clamp(2rem,4vw,3.2rem)] font-semibold text-ink"
          >
            {copy.title}
          </h1>
          <p className="mt-4 text-[1.05rem] text-muted">{copy.intro}</p>
        </div>

        <VisualSections locale={locale} copy={copy} />
        <MotionSections locale={locale} />
        <InteractiveSections copy={copy} searchParams={resolvedSearchParams} />
      </div>
    </PageTransition>
  );
}
