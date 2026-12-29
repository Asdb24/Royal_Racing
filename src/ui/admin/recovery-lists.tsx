'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  retryDeadJobAction,
  retryFailedRefundAction,
} from '@/app/[locale]/admin/_actions/recovery-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { AdminRecoveryData, PlainRecoveryDescription } from '@/modules/admin';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { AdminSubmitButton } from './admin-submit-button';
import { CollapsiblePanel } from './collapsible-panel';
import { formatOperationalDateTime } from './format-operational-time';
import { RecoveryPagination } from './recovery-pagination';
import { useAdminFormFocus } from './use-admin-form-focus';

function FailedRefundsSection({
  data,
  refundDescriptions,
}: {
  data: AdminRecoveryData;
  refundDescriptions: Record<number, PlainRecoveryDescription>;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.recovery');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(retryFailedRefundAction, INITIAL_ADMIN_ACTION_STATE);
  const summaryRef = useAdminFormFocus(state);
  const [highlightedRefundId, setHighlightedRefundId] = useState<number | null>(data.highlightedRefundId ?? null);
  const lastFocusedIdRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const applyHighlight = () => {
      if (cancelled) return;
      const match = /^#refund-(\d+)$/.exec(window.location.hash);
      const id = match ? Number.parseInt(match[1]!, 10) : (data.highlightedRefundId ?? null);
      if (id === null || !Number.isInteger(id)) {
        lastFocusedIdRef.current = null;
        setHighlightedRefundId(null);
        return;
      }
      setHighlightedRefundId(id);
      if (id === lastFocusedIdRef.current) return;
      const target = document.getElementById(`refund-${id}`);
      if (target instanceof HTMLElement) {
        lastFocusedIdRef.current = id;
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
      }
    };
    queueMicrotask(applyHighlight);
    window.addEventListener('hashchange', applyHighlight);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', applyHighlight);
    };
  }, [data.failedRefunds, data.highlightedRefundId]);

  return (
    <section aria-labelledby="failed-refunds-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="failed-refunds-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('failedRefundsHeading', { count: data.failedRefundsPage.total })}
      </h2>
      <p className="rr-prose text-base text-muted">{t('failedRefundsIntro')}</p>
      <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {data.failedRefunds.length === 0 ? (
        <p className="border-y border-rule py-6 text-base text-muted">{t('noFailedRefunds')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule border-y border-rule p-0">
          {data.failedRefunds.map((refund) => {
            const plain = refundDescriptions[refund.id] ?? {
              summaryKey: `plainRefunds.${refund.reason}.what`,
              actionKey: `plainRefunds.${refund.reason}.action`,
            };
            return (
              <li
                key={refund.id}
                id={`refund-${refund.id}`}
                tabIndex={-1}
                className={`flex scroll-mt-6 flex-col gap-3 py-4 target:bg-mist target:px-3 focus-visible:outline-[3px] focus-visible:outline-ink min-[768px]:flex-row min-[768px]:items-start min-[768px]:justify-between ${
                  highlightedRefundId === refund.id ? 'rounded-[6px] border-2 border-ink bg-mist px-3' : ''
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-base font-semibold text-ink tabular-nums">
                    {t('refundItemTitle', { id: refund.id, amount: formatMoney(refund.amountMinor, refund.currency, locale) })}
                    {' · '}
                    <Link href={`/admin/orders/${refund.orderCode}`} className="inline-flex min-h-[44px] items-center underline hover:text-turf">
                      {refund.orderCode}
                    </Link>
                  </p>
                  <p className="text-base text-ink">{t(plain.summaryKey as 'plainRefunds.admin.what')}</p>
                  <p className="text-base text-muted">{t(plain.actionKey as 'plainRefunds.admin.action')}</p>
                  <p className="text-base text-muted tabular-nums">
                    {t('attemptLabel', { attempt: refund.attempt })}
                    {' · '}
                    {refund.lastFailedAt
                      ? t('lastFailedAtLabel', { time: formatOperationalDateTime(refund.lastFailedAt, locale) })
                      : t('noTimeRecorded')}
                  </p>
                  <div className="pt-1">
                    <CollapsiblePanel title={t('technicalDetailsLabel')}>
                      <dl className="space-y-1 text-base">
                        <div><dt className="inline font-semibold text-ink">{t('keyLabel')}: </dt><dd className="inline break-all text-muted">{refund.key}</dd></div>
                        {refund.gatewayRef ? <div><dt className="inline font-semibold text-ink">{t('gatewayRefLabel')}: </dt><dd className="inline break-all text-muted">{refund.gatewayRef}</dd></div> : null}
                        {refund.note ? <div><dt className="inline font-semibold text-ink">{t('noteLabel')}: </dt><dd className="inline break-words text-muted" dir="auto">{refund.note}</dd></div> : null}
                      </dl>
                    </CollapsiblePanel>
                  </div>
                </div>
                <form action={formAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="refundId" value={String(refund.id)} />
                  <AdminSubmitButton label={t('retryRefundButton')} pendingLabel={tShared('working')} ariaLabel={`${t('retryRefundButton')} #${refund.id}`} variant="primary" />
                </form>
              </li>
            );
          })}
        </ul>
      )}
      <RecoveryPagination
        paramName="refundPage"
        page={data.failedRefundsPage.page}
        pages={data.failedRefundsPage.pages}
        otherParamName="jobPage"
        otherPage={data.deadJobsPage.page}
        ariaLabel={t('failedRefundsPaginationNav')}
      />
    </section>
  );
}

function DeadJobsSection({
  data,
  jobDescriptions,
}: {
  data: AdminRecoveryData;
  jobDescriptions: Record<number, PlainRecoveryDescription>;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.recovery');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(retryDeadJobAction, INITIAL_ADMIN_ACTION_STATE);
  const summaryRef = useAdminFormFocus(state);

  return (
    <section aria-labelledby="dead-jobs-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="dead-jobs-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('deadJobsHeading', { count: data.deadJobsPage.total })}
      </h2>
      <p className="rr-prose text-base text-muted">{t('deadJobsIntro')}</p>
      <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {data.deadJobs.length === 0 ? (
        <p className="border-y border-rule py-6 text-base text-muted">{t('noDeadJobs')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule border-y border-rule p-0">
          {data.deadJobs.map((job) => {
            const plain = jobDescriptions[job.id] ?? {
              summaryKey: `plainJobs.${job.kind}.what`,
              actionKey: `plainJobs.${job.kind}.action`,
            };
            const orderCode = data.deadJobOrderCodes?.[job.id];
            return (
              <li key={job.id} className="flex flex-col gap-3 py-4 min-[768px]:flex-row min-[768px]:items-start min-[768px]:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-base font-semibold text-ink tabular-nums">
                    {t(`jobKinds.${job.kind}` as 'jobKinds.order_paid_mail')} · #{job.id}
                    {orderCode ? (
                      <>
                        {' · '}
                        <Link
                          href={`/admin/orders/${orderCode}`}
                          className="inline-flex min-h-[44px] items-center underline hover:text-turf"
                        >
                          {t('orderLinkLabel', { code: orderCode })}
                        </Link>
                      </>
                    ) : null}
                  </p>
                  <p className="text-base text-ink">{t(plain.summaryKey as 'plainJobs.order_paid_mail.what')}</p>
                  <p className="text-base text-muted">{t(plain.actionKey as 'plainJobs.order_paid_mail.action')}</p>
                  <p className="text-base text-muted tabular-nums">
                    {t('attemptsLabel', { attempts: job.attempts })}
                    {' · '}
                    {t('createdAtLabel', { time: formatOperationalDateTime(job.createdAt, locale) })}
                  </p>
                  <div className="pt-1">
                    <CollapsiblePanel title={t('technicalDetailsLabel')}>
                      <dl className="space-y-1 text-base">
                        <div><dt className="inline font-semibold text-ink">{t('keyLabel')}: </dt><dd className="inline break-all text-muted">{job.dedupeKey}</dd></div>
                        {job.lastError ? <div><dt className="inline font-semibold text-ink">{t('errorCodeLabel')}: </dt><dd className="inline break-words text-finish" dir="auto">{job.lastError}</dd></div> : null}
                      </dl>
                    </CollapsiblePanel>
                  </div>
                </div>
                <form action={formAction}>
                  <input type="hidden" name="locale" value={locale} />
                  <input type="hidden" name="jobId" value={String(job.id)} />
                  <AdminSubmitButton label={t('retryJobButton')} pendingLabel={tShared('working')} ariaLabel={`${t('retryJobButton')} #${job.id}`} variant="primary" />
                </form>
              </li>
            );
          })}
        </ul>
      )}
      <RecoveryPagination
        paramName="jobPage"
        page={data.deadJobsPage.page}
        pages={data.deadJobsPage.pages}
        otherParamName="refundPage"
        otherPage={data.failedRefundsPage.page}
        ariaLabel={t('deadJobsPaginationNav')}
      />
    </section>
  );
}

export function RecoveryLists({
  data,
  refundDescriptions,
  jobDescriptions,
}: {
  data: AdminRecoveryData;
  refundDescriptions: Record<number, PlainRecoveryDescription>;
  jobDescriptions: Record<number, PlainRecoveryDescription>;
}) {
  return (
    <div className="flex flex-col gap-10">
      <FailedRefundsSection data={data} refundDescriptions={refundDescriptions} />
      <DeadJobsSection data={data} jobDescriptions={jobDescriptions} />
    </div>
  );
}
