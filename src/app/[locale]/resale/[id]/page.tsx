import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { PageTransition } from '@/ui/page-transition';
import { ProperName } from '@/ui/proper-name';
import { MarketDetail } from '@/ui/resale/market-detail';
import { MarketHoldPanel } from '@/ui/resale/market-hold-panel';
import { holdResaleListingStateAction } from '../actions';
import { loadResaleDetailPageData } from './resale-detail-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, id } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await getViewer(db(), await headers());
  const [t, data] = await Promise.all([
    getTranslations({ locale, namespace: 'resale.market' }),
    loadResaleDetailPageData(id, viewer),
  ]);
  if (!data) {
    return {
      title: t('notFoundMetaTitle'),
      description: t('notFoundMetaDescription'),
      robots: { index: false, follow: false },
    };
  }
  const race = locale === 'ja' && data.raceNameJa ? data.raceNameJa : data.raceNameEn;
  return {
    ...buildPageMetadata({
      locale,
      pathname: `/resale/${data.id}`,
      title: t('detailMetaTitle', { race }),
      description: t('detailMetaDescription'),
    }),
    robots: { index: false, follow: false },
  };
}

export default async function ResaleDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await getViewer(db(), await headers());
  const [t, data] = await Promise.all([
    getTranslations({ locale, namespace: 'resale.market.detail' }),
    loadResaleDetailPageData(id, viewer),
  ]);
  if (!data) notFound();

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <Link
          href="/resale"
          transitionTypes={['nav-back']}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-base text-ink underline underline-offset-4 hover:bg-mist"
        >
          <span aria-hidden="true">←</span>
          <span>{t('backToMarket')}</span>
        </Link>

        <header className="mt-3 space-y-2 pb-6">
          <p className="text-[max(16px,0.9rem)] font-medium text-muted">{t('eyebrow')}</p>
          <h1 tabIndex={-1} className="text-[clamp(1.9rem,4vw,2.75rem)] font-semibold text-ink">
            <ProperName nameEn={data.raceNameEn} nameJa={data.raceNameJa} locale={locale} />
          </h1>
        </header>

        <div className="grid grid-cols-1 gap-8 min-[960px]:grid-cols-[minmax(0,1fr)_340px] min-[960px]:items-start">
          <MarketDetail data={data} locale={locale} />
          <MarketHoldPanel
            listingId={data.id}
            locale={locale}
            blockReason={data.blockReason}
            holdMinutes={data.holdMinutes}
            salesCloseMinutes={data.salesCloseMinutes}
            ticketsPerDay={data.ticketsPerDay}
            viewerHeldOrderCode={data.viewerHeldOrder?.code ?? null}
            viewerIsDemo={data.viewerIsDemo}
            holdAction={holdResaleListingStateAction}
          />
        </div>
      </div>
    </PageTransition>
  );
}
