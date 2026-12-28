'use client';

import { useActionState, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  retryDeadJobAction,
  retryFailedRefundAction,
} from '@/app/[locale]/admin/_actions/order-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { AdminRecoveryData } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { useAdminFormFocus } from './use-admin-form-focus';

function FailedRefundsSection({
  items,
}: {
  items: AdminRecoveryData['failedRefunds'];
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.recovery');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    retryFailedRefundAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);
  const [highlightedRefundId, setHighlightedRefundId] = useState<number | null>(null);

  useEffect(() => {
    const syncFromHash = () => {
      const match = /^#refund-(\d+)$/.exec(window.location.hash);
      if (!match) {
        setHighlightedRefundId(null);
        return;
      }
      const id = Number.parseInt(match[1]!, 10);
      setHighlightedRefundId(Number.isInteger(id) ? id : null);
      const target = document.getElementById(`refund-${id}`);
      if (target instanceof HTMLElement) {
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [items]);

  return (
    <section aria-labelledby="failed-refunds-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="failed-refunds-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('failedRefundsHeading', { count: items.length })}
      </h2>
      <p className="rr-prose text-base text-muted">{t('failedRefundsIntro')}</p>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {items.length === 0 ? (
        <p className="border-y border-rule py-6 text-base text-muted">{t('noFailedRefunds')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule border-y border-rule p-0">
          {items.map((refund) => (
            <li
              key={refund.id}
              id={`refund-${refund.id}`}
              tabIndex={-1}
              className={`flex scroll-mt-6 flex-col gap-3 py-4 target:bg-mist target:px-3 focus-visible:outline-[3px] focus-visible:outline-ink min-[768px]:flex-row min-[768px]:items-center min-[768px]:justify-between ${
                highlightedRefundId === refund.id
                  ? 'rounded-[6px] border-2 border-ink bg-mist px-3'
                  : ''
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-ink tabular-nums">
                  {t('refundItemTitle', {
                    id: refund.id,
                    amount: formatMoney(refund.amountMinor, refund.currency, locale),
                  })}
                  {' · '}
                  <Link
                    href={`/admin/orders/${refund.orderCode}`}
                    className="inline-flex min-h-[44px] items-center underline hover:text-turf"
                  >
                    {refund.orderCode}
                  </Link>
                </p>
                <p className="mt-1 text-[0.9rem] text-muted">
                  {t(`refundReasons.${refund.reason}` as 'refundReasons.admin')}
                  {' · '}
                  {t('attemptLabel', { attempt: refund.attempt })}
                </p>
                {refund.note ? (
                  <p className="mt-1 break-words text-[0.9rem] text-ink" dir="auto">{refund.note}</p>
                ) : null}
              </div>
              <form action={formAction}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="refundId" value={String(refund.id)} />
                <SubmitButton
                  label={t('retryRefundButton')}
                  pendingLabel={tShared('working')}
                  ariaLabel={`${t('retryRefundButton')} #${refund.id}`}
                  variant="primary"
                />
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DeadJobsSection({ items }: { items: AdminRecoveryData['deadJobs'] }) {
  const locale = useLocale();
  const t = useTranslations('admin.recovery');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    retryDeadJobAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);

  return (
    <section aria-labelledby="dead-jobs-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
      <h2 id="dead-jobs-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('deadJobsHeading', { count: items.length })}
      </h2>
      <p className="rr-prose text-base text-muted">{t('deadJobsIntro')}</p>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {items.length === 0 ? (
        <p className="border-y border-rule py-6 text-base text-muted">{t('noDeadJobs')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule border-y border-rule p-0">
          {items.map((job) => (
            <li
              key={job.id}
              className="flex flex-col gap-3 py-4 min-[768px]:flex-row min-[768px]:items-center min-[768px]:justify-between"
            >
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-ink tabular-nums">
                  {t(`jobKinds.${job.kind}` as 'jobKinds.order_paid_mail')}
                  {' · #'}
                  {job.id}
                </p>
                <p className="mt-1 text-[0.9rem] text-muted tabular-nums">
                  {t('attemptsLabel', { attempts: job.attempts })}
                </p>
                {job.lastError ? (
                  <p className="mt-1 break-words text-[0.9rem] text-finish">{job.lastError}</p>
                ) : null}
              </div>
              <form action={formAction}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="jobId" value={String(job.id)} />
                <SubmitButton
                  label={t('retryJobButton')}
                  pendingLabel={tShared('working')}
                  ariaLabel={`${t('retryJobButton')} #${job.id}`}
                  variant="primary"
                />
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function RecoveryLists({ data }: { data: AdminRecoveryData }) {
  return (
    <div className="flex flex-col gap-10">
      <FailedRefundsSection items={data.failedRefunds} />
      <DeadJobsSection items={data.deadJobs} />
    </div>
  );
}
