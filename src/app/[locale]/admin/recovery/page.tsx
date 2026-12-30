import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import {
  describeDeadJob,
  describeFailedRefund,
  getAdminRecoveryData,
  type PlainRecoveryDescription,
} from '@/modules/admin';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { RecoveryLists } from '@/ui/admin/recovery-lists';
import {
  buildAdminMetadata,
  firstParam,
  parsePageParam,
  requireAdminPage,
} from '../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/recovery', 'admin.recovery');
}

export default async function AdminRecoveryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const rawRefundPage = firstParam(query.refundPage);
  const refundPage = rawRefundPage.trim().length > 0 ? parsePageParam(rawRefundPage) : undefined;
  const rawRefundId = firstParam(query.refundId);
  const parsedRefundId = rawRefundId && /^\d+$/.test(rawRefundId) ? Number(rawRefundId) : 0;
  const refundId =
    Number.isSafeInteger(parsedRefundId) && parsedRefundId >= 1 && parsedRefundId <= 2_147_483_647
      ? parsedRefundId
      : undefined;
  const jobPage = parsePageParam(firstParam(query.jobPage));

  const result = await getAdminRecoveryData(db(), viewer, {
    refundPage,
    refundId,
    jobPage,
    pageSize: 20,
  });
  if (!result.ok) {
    notFound();
  }

  const t = await getTranslations({ locale, namespace: 'admin.recovery' });
  const refundDescriptions: Record<number, PlainRecoveryDescription> = Object.fromEntries(
    result.value.failedRefunds.map((refund) => [refund.id, describeFailedRefund(refund.reason)]),
  );
  const jobDescriptions: Record<number, PlainRecoveryDescription> = Object.fromEntries(
    result.value.deadJobs.map((job) => [job.id, describeDeadJob(job)]),
  );

  return (
    <div className="flex flex-col gap-8">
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

      <RecoveryLists
        data={result.value}
        refundDescriptions={refundDescriptions}
        jobDescriptions={jobDescriptions}
      />
    </div>
  );
}
