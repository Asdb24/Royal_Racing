import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { getAdminResaleListing } from '@/modules/resale';
import { formatOperationalDateTime } from '@/ui/admin/format-operational-time';
import { AdminResaleCancelForm } from '@/ui/admin/resale/admin-resale-cancel-form';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, requireAdminPage } from '../../../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, `/admin/resale/${id}/cancel`, 'admin.resale.cancelPage');
}

export default async function AdminCancelResalePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const listingId = /^[1-9]\d{0,9}$/.test(id) ? Number(id) : 0;
  if (!listingId) notFound();

  const result = await getAdminResaleListing(db(), viewer, listingId);
  if (!result.ok || !result.value) notFound();

  const listing = result.value;
  const [t, tResale, tStand, tShared] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.resale.cancelPage' }),
    getTranslations({ locale, namespace: 'admin.resale' }),
    getTranslations({ locale, namespace: 'admin.stands' }),
    getTranslations({ locale, namespace: 'admin.shared' }),
  ]);
  const isActive = listing.status === 'listed' || listing.status === 'held';

  return (
    <div className="flex flex-col gap-8">
      <div>
        <Link
          href="/admin/resale"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {t('backLink')}
        </Link>
      </div>

      <header className="space-y-2">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink tabular-nums">
          {t('heading', { id: listing.id })}
        </h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>

      <dl className="grid grid-cols-1 gap-4 border-y border-rule py-5 min-[640px]:grid-cols-2 min-[960px]:grid-cols-4">
        <div>
          <dt className="text-sm text-muted">{tResale('statusFilterLabel')}</dt>
          <dd className="text-base font-semibold text-ink">{tResale(`status.${listing.status}`)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{tResale('table.raceDay')}</dt>
          <dd className="text-base text-ink tabular-nums">
            {formatRaceDate(listing.onDate, locale)} · {tStand(listing.standCode)} · {listing.seatLabel ?? tResale('generalAdmission')}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{tResale('sellerOrderLabel')}</dt>
          <dd className="text-base text-ink tabular-nums">
            {listing.sellerOrderCode}
            {listing.sellerEmail ? ` (${listing.sellerEmail})` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{tResale('askPriceLabel')}</dt>
          <dd className="text-base font-semibold text-ink tabular-nums">
            {formatMoney(listing.askPriceMinor, listing.currency, locale)}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{tResale('originalPriceLabel')}</dt>
          <dd className="text-base text-ink tabular-nums">
            {formatMoney(listing.originalPriceMinor, listing.currency, locale)}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{tResale('buyerOrderLabel')}</dt>
          <dd className="text-base text-ink tabular-nums">
            {listing.buyerOrderCode ?? tShared('emptyDash')}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{tResale('listedAtLabel')}</dt>
          <dd className="text-base text-ink tabular-nums">
            {formatOperationalDateTime(listing.listedAt, locale)}
          </dd>
        </div>
        {listing.holdExpiresAt ? (
          <div>
            <dt className="text-sm text-muted">{tResale('holdExpiresLabel')}</dt>
            <dd className="text-base text-ink tabular-nums">
              {formatOperationalDateTime(listing.holdExpiresAt, locale)}
            </dd>
          </div>
        ) : null}
      </dl>

      {listing.demoProtected ? (
        <DemoReadOnlyNotice locale={locale} scope="resale" />
      ) : !isActive ? (
        <p className="rounded-[6px] border border-rule bg-surface p-4 text-base text-muted">
          {t('alreadyClosedNote')}
        </p>
      ) : (
        <AdminResaleCancelForm listingId={listing.id} sellerOrderCode={listing.sellerOrderCode} />
      )}
    </div>
  );
}
