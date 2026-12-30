import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { listPackages } from '@/modules/packages';
import { PageTransition } from '@/ui/page-transition';
import { PackageList } from '@/ui/packages/package-list';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'packages' });
  return buildPageMetadata({
    locale,
    pathname: '/packages',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function PackagesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const [t, viewer] = await Promise.all([
    getTranslations({ locale, namespace: 'packages' }),
    getViewer(db(), await headers()),
  ]);
  const items = await listPackages(db(), { viewerIsDemo: viewer?.isDemo === true });

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <header className="space-y-2 pb-8">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
            {t('heading')}
          </h1>
          <p className="max-w-[65ch] text-base text-muted">{t('intro')}</p>
        </header>
        <PackageList packages={items} locale={locale} />
      </div>
    </PageTransition>
  );
}
