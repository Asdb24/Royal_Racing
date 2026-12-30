import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminOverview, type RaceDayStatus } from '@/modules/admin';
import type { Role } from '@/modules/identity';
import { AuditList } from '@/ui/admin/audit-list';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { buttonClasses } from '@/ui/button';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from './admin-page-data';

const STATUS_ORDER: readonly RaceDayStatus[] = [
  'draft',
  'on_sale',
  'closed',
  'finished',
  'cancelled',
];

const ROLE_ORDER: readonly Role[] = ['admin', 'gate', 'customer'];

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin', 'admin.overview');
}

export default async function AdminOverviewPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const result = await getAdminOverview(db(), viewer);
  if (!result.ok) {
    notFound();
  }

  const [t, tStatus, tRoles] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.overview' }),
    getTranslations({ locale, namespace: 'admin.status' }),
    getTranslations({ locale, namespace: 'admin.roles' }),
  ]);

  const data = result.value;
  const readOnly = isDemoAdminViewer(viewer);

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {t('heading')}
        </h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>

      <ImpactNotice
        what={t('impactWhat')}
        who={t('impactWho')}
        orders={t('impactOrders')}
      />

      <div className="grid grid-cols-1 gap-8 min-[900px]:grid-cols-2">
        <section aria-labelledby="overview-days-heading" className="border-t border-rule pt-6">
          <h2 id="overview-days-heading" className="text-[1.4rem] font-semibold text-ink">
            {t('raceDaysHeading')}
          </h2>
          <dl className="mt-4 divide-y divide-rule border-y border-rule">
            {STATUS_ORDER.map((status) => (
              <div key={status} className="flex items-center justify-between gap-4 py-3 text-base">
                <dt className="text-muted">{tStatus(status)}</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {data.raceDayCounts[status]}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/admin/race-days" className={buttonClasses('primary')}>
              {t('openRaceDays')}
            </Link>
            <Link href="/admin/orders" className={buttonClasses('quiet')}>
              {t('openOrders')}
            </Link>
            <Link href="/admin/settings" className={buttonClasses('quiet')}>
              {t('openSettings')}
            </Link>
          </div>
        </section>

        <section aria-labelledby="overview-users-heading" className="border-t border-rule pt-6">
          <h2 id="overview-users-heading" className="text-[1.4rem] font-semibold text-ink">
            {t('usersHeading')}
          </h2>
          <dl className="mt-4 divide-y divide-rule border-y border-rule">
            {ROLE_ORDER.map((role) => (
              <div key={role} className="flex items-center justify-between gap-4 py-3 text-base">
                <dt className="text-muted">{tRoles(role)}</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {data.userCounts[role]}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/admin/users" className={buttonClasses('quiet')}>
              {readOnly ? t('openUsersDemo') : t('openUsers')}
            </Link>
          </div>
        </section>
      </div>

      <section aria-labelledby="overview-content-heading" className="border-t border-rule pt-6">
        <h2 id="overview-content-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('contentHeading')}
        </h2>
        <p className="mt-1 text-base text-muted">{readOnly ? t('contentIntroDemo') : t('contentIntro')}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/admin/venues" className={buttonClasses('quiet')}>
            {readOnly ? t('openVenuesDemo') : t('openVenues')}
          </Link>
          <Link href="/admin/horses" className={buttonClasses('quiet')}>
            {readOnly ? t('openHorsesDemo') : t('openHorses')}
          </Link>
          <Link href="/admin/jockeys" className={buttonClasses('quiet')}>
            {readOnly ? t('openJockeysDemo') : t('openJockeys')}
          </Link>
          <Link href="/admin/import" className={buttonClasses('quiet')}>
            {readOnly ? t('openImportDemo') : t('openImport')}
          </Link>
        </div>
      </section>

      <section aria-labelledby="overview-recovery-heading" className="border-t border-rule pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 id="overview-recovery-heading" className="text-[1.4rem] font-semibold text-ink">
              {t('recoveryHeading')}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {t('recoverySummary', {
                refunds: data.failedRefundCount,
                jobs: data.deadJobCount,
              })}
            </p>
          </div>
          <Link href="/admin/recovery" className={buttonClasses('quiet')}>
            {t('openRecovery')}
          </Link>
        </div>
      </section>

      <section aria-labelledby="overview-audit-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 id="overview-audit-heading" className="text-[1.4rem] font-semibold text-ink">
              {t('auditHeading')}
            </h2>
            <p className="mt-1 text-sm text-muted tabular-nums">
              {t('auditCount', { count: data.auditTotal })}
            </p>
          </div>
          <Link href="/admin/audit" className={buttonClasses('quiet')}>
            {t('openAudit')}
          </Link>
        </div>

        {data.recentAudit.length === 0 ? (
          <p className="border-y border-rule py-6 text-base text-muted">{t('noAudit')}</p>
        ) : (
          <AuditList items={data.recentAudit} />
        )}
      </section>
    </div>
  );
}
