import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { buttonClasses } from '@/ui/button';
import { EmptyState } from '@/ui/empty-state';
import { PageTransition } from '@/ui/page-transition';
import { MarketFilters } from '@/ui/resale/market-filters';
import { MarketListingList } from '@/ui/resale/market-listing-list';
import { loadResaleMarketPageData } from './resale-market-data';
import {
  buildResaleHref,
  hasRawFilterOrPage,
  type RawSearchParams,
} from './resale-market-params';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<RawSearchParams>;
}): Promise<Metadata> {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'resale.market' });
  const meta = buildPageMetadata({
    locale,
    pathname: '/resale',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
  if (hasRawFilterOrPage(query)) {
    return { ...meta, robots: { index: false, follow: false } };
  }
  return meta;
}

export default async function ResaleMarketPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const [{ locale: rawLocale }, rawQuery] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await getViewer(db(), await headers());
  const [t, data] = await Promise.all([
    getTranslations({ locale, namespace: 'resale.market' }),
    loadResaleMarketPageData(rawQuery, viewer),
  ]);

  const moreHref = data.nextCursor
    ? buildResaleHref({
        raceDay: data.parsed.raceDayParam,
        stand: data.parsed.standParam,
        sort: data.parsed.sort,
        cursor: data.nextCursor,
      })
    : null;
  const firstPageHref = data.parsed.cursor
    ? buildResaleHref({
        raceDay: data.parsed.raceDayParam,
        stand: data.parsed.standParam,
        sort: data.parsed.sort,
      })
    : null;
  const showStatusLine = data.items.length > 0 || data.parsed.hasActiveFilters;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <header className="space-y-3 pb-6">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
            {t('heading')}
          </h1>
          <p className="rr-prose text-base text-muted">{t('intro')}</p>
          {data.viewerIsDemo ? (
            <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{t('demoNote')}</p>
          ) : null}
        </header>

        {data.activeHold ? (
          <div className="mb-6 flex flex-col gap-3 border-l-4 border-ink bg-mist px-5 py-4 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between">
            <p className="min-w-0 flex-1 text-base text-ink">
              {t('activeHoldBanner', { code: data.activeHold.code })}
            </p>
            <Link href={`/checkout/${data.activeHold.code}`} className={buttonClasses('primary')}>
              {t('activeHoldCta')}
            </Link>
          </div>
        ) : null}

        <MarketFilters
          filterOptions={data.filterOptions}
          raceDayParam={data.parsed.raceDayParam}
          selectedRaceDayId={data.parsed.raceDayId}
          standParam={data.parsed.standParam}
          sort={data.parsed.sort}
          hasActiveFilters={data.parsed.hasActiveFilters}
          locale={locale}
        />

        {showStatusLine ? (
          <p role="status" aria-live="polite" className="mt-5 text-[max(16px,0.9rem)] text-muted tabular-nums">
            {data.items.length === 0
              ? t('resultsFilteredEmpty')
              : t('resultsCount', { count: data.items.length })}
          </p>
        ) : null}

        {data.items.length === 0 ? (
          <EmptyState
            className="mt-4"
            title={t('empty.title')}
            body={t('empty.body')}
            action={{ href: '/season', label: t('empty.browseRaceDays'), variant: 'primary' }}
            secondaryAction={
              data.parsed.hasActiveFilters
                ? { href: '/resale', label: t('empty.clearFilters'), variant: 'quiet' }
                : undefined
            }
          />
        ) : (
          <MarketListingList
            items={data.items}
            directionsByRaceDay={data.directionsByRaceDay}
            locale={locale}
          />
        )}

        {firstPageHref || moreHref ? (
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {firstPageHref ? (
              <Link href={firstPageHref} className={buttonClasses('quiet')}>
                {t('backToFirstPage')}
              </Link>
            ) : null}
            {moreHref ? (
              <Link href={moreHref} className={buttonClasses('quiet')}>
                {t('showMore')}
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </PageTransition>
  );
}
