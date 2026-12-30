import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { previewCancelRaceDay } from '@/modules/admin';
import { AdminProperName } from '@/ui/admin/admin-proper-name';
import { CancelRaceDayForm } from '@/ui/admin/cancel-race-day-form';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { DemoReadOnlyNotice } from '@/ui/demo';
import {
  buildAdminMetadata,
  isRaceDayLockedForDemo,
  isDemoAdminViewer,
  requireAdminPage,
} from '../../../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(
    resolved,
    `/admin/race-days/${slug}/cancel`,
    'admin.cancelRaceDay',
  );
}

export default async function AdminCancelRaceDayPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const result = await previewCancelRaceDay(db(), viewer, slug);
  if (!result.ok || !result.value) {
    notFound();
  }

  const preview = result.value;
  const demoBlocked =
    isDemoAdminViewer(viewer) && (await isRaceDayLockedForDemo(preview.raceDay.id));
  const t = await getTranslations({ locale, namespace: 'admin.cancelRaceDay' });

  return (
    <div className="flex flex-col gap-8">
      <div>
        <Link
          href={`/admin/race-days/${preview.raceDay.slug}`}
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {t('backLink')}
        </Link>
      </div>

      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {preview.isResuming ? t('resumeHeading') : t('heading')}
        </h1>
        <p className="text-base text-ink">
          <AdminProperName
            nameEn={preview.venue.nameEn}
            nameJa={preview.venue.nameJa}
            locale={locale}
          />
        </p>
        <p className="text-base text-ink tabular-nums">
          {formatRaceDate(preview.raceDay.onDate, locale)}
        </p>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>

      {demoBlocked ? (
        <DemoReadOnlyNotice locale={locale} scope="cancelRaceDay" />
      ) : (
        <ImpactNotice
          what={t('impactWhat')}
          who={t('impactWho')}
          orders={t('impactOrders', {
            pending: preview.pendingOrders,
            refundable: preview.refundableOrders,
          })}
        />
      )}

      <CancelRaceDayForm preview={preview} demoBlocked={demoBlocked} showDemoNotice={false} />
    </div>
  );
}
