import { asc, inArray, sql } from 'drizzle-orm';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db, queryRows } from '@/db/client';
import { venues } from '@/db/schema';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminPackageDetail } from '@/modules/packages';
import { AdminPackageDaysForm, type CandidateRaceDay } from '@/ui/admin/packages/package-days-form';
import { AdminPackageDetailsForm } from '@/ui/admin/packages/package-details-form';
import { AdminPackagePricingPreview } from '@/ui/admin/packages/package-pricing-preview';
import { AdminPackageStatusPanel } from '@/ui/admin/packages/package-status-panel';
import { formatDiscountPercent, localizedPackageName } from '@/ui/packages/package-format';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, `/admin/packages/${slug}`, 'admin.packages');
}

export default async function AdminPackageDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const database = db();
  const res = await getAdminPackageDetail(database, viewer, slug);
  if (!res.ok || !res.value) notFound();
  const pkg = res.value;
  const readOnly = isDemoAdminViewer(viewer) && !pkg.isDemo;

  const [t, venueRows, candidateRows] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.packages' }),
    database
      .select({ id: venues.id, nameEn: venues.nameEn, nameJa: venues.nameJa })
      .from(venues)
      .where(inArray(venues.status, ['active', 'seasonal']))
      .orderBy(asc(venues.nameEn)),
    queryRows<{
      id: number;
      on_date: string;
      status: string;
      featured_name_en: string | null;
      featured_name_ja: string | null;
    }>(
      database,
      sql`
        SELECT rd.id, rd.on_date::text AS on_date, rd.status,
          fr.name_en AS featured_name_en, fr.name_ja AS featured_name_ja
        FROM race_days rd
        LEFT JOIN LATERAL (
          SELECT rs.name_en, rs.name_ja FROM races r
          JOIN race_series rs ON rs.id = r.series_id
          WHERE r.race_day_id = rd.id
          ORDER BY r.grade IS NULL ASC, r.grade ASC, r.id ASC
          LIMIT 1
        ) fr ON true
        WHERE rd.venue_id = ${pkg.venueId}
          AND rd.status NOT IN ('finished', 'cancelled')
        ORDER BY rd.on_date ASC, rd.id ASC
        LIMIT 60
      `,
    ),
  ]);

  const candidates: CandidateRaceDay[] = candidateRows.map((r) => ({
    id: Number(r.id),
    onDate: r.on_date,
    status: r.status,
    featuredNameEn: r.featured_name_en,
    featuredNameJa: r.featured_name_ja,
  }));

  return (
    <div className="space-y-8">
      <Link
        href="/admin/packages"
        className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
      >
        {t('detailBackLink')}
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold text-ink">
            {t(`status.${pkg.status}`)}
          </span>
          <span className="text-base text-muted tabular-nums">
            {t('discountSummary', { percent: formatDiscountPercent(pkg.discountBps, locale) })}
          </span>
        </div>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {localizedPackageName(pkg, locale)}
        </h1>
        {readOnly ? (
          <p className="rounded-[6px] border border-field bg-mist px-4 py-3 text-base text-ink">
            {t('demoReadOnlyNotice')}
          </p>
        ) : null}
      </header>

      <AdminPackageStatusPanel pkg={pkg} readOnly={readOnly} locale={locale} />
      <AdminPackageDaysForm pkg={pkg} candidateDays={candidates} readOnly={readOnly} locale={locale} />
      <AdminPackageDetailsForm pkg={pkg} venues={venueRows} readOnly={readOnly} locale={locale} />
      <AdminPackagePricingPreview pkg={pkg} locale={locale} />
    </div>
  );
}
