'use client';

import { useActionState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { changeRaceDayStatusAction } from '@/app/[locale]/admin/_actions/race-day-status-action';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminRaceDayDetail, RaceDayStatus } from '@/modules/admin';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { DANGER_BUTTON_CLASSES, guardFormSubmit } from '@/ui/submit-button';
import { AdminStaleBox } from './admin-stale-box';
import { AdminSubmitButton } from './admin-submit-button';
import { DemoBlockedNote } from './demo-blocked-note';
import { useAdminFormFocus } from './use-admin-form-focus';

const FINISH_SUMMARY_CLASSES =
  'rr-btn inline-flex min-h-[48px] cursor-pointer list-none items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-5 font-medium text-finish hover:bg-finish hover:text-paper [&::-webkit-details-marker]:hidden';

function FinishTransitionCard({
  day, locale, label, hint, describedBy, disabled = false, pending = false, formAction,
}: {
  day: AdminRaceDayDetail;
  locale: string;
  label: string;
  hint: string;
  describedBy: string | undefined;
  disabled?: boolean;
  pending?: boolean;
  formAction: (payload: FormData) => void;
}) {
  const t = useTranslations('admin.raceDayDetail');
  const tShared = useTranslations('admin.shared');

  return (
    <div className="flex flex-col justify-between gap-3 rounded-[6px] border border-rule bg-surface p-5">
      <p className="text-sm text-muted">{hint}</p>
      {disabled ? (
        <div>
          <button type="button" disabled aria-describedby={describedBy} className={DANGER_BUTTON_CLASSES}>
            {label}
          </button>
        </div>
      ) : (
        <details>
          <summary aria-describedby={describedBy} className={FINISH_SUMMARY_CLASSES}>
            {label}
          </summary>
          <form action={formAction} onSubmit={guardFormSubmit(pending)} className="mt-3 flex flex-col gap-3 rounded-[6px] border border-finish bg-surface p-4">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="raceDayId" value={String(day.id)} />
            <input type="hidden" name="slug" value={day.slug} />
            <input type="hidden" name="from" value={day.status} />
            <input type="hidden" name="to" value="finished" />
            <input type="hidden" name="confirmFinish" value="1" />
            <p className="text-base font-semibold text-ink">{t('confirmFinishHeading')}</p>
            <p className="text-sm text-ink">{t('confirmFinishBody')}</p>
            {day.gateOpen ? (
              <p className="rounded-[6px] border border-ink bg-mist p-3 text-sm font-medium text-ink">
                {t('confirmFinishGateWarning')}
              </p>
            ) : null}
            <div>
              <AdminSubmitButton label={t('confirmFinishButton')} pendingLabel={tShared('working')} variant="danger" pending={pending} ariaDescribedBy={describedBy} />
            </div>
          </form>
        </details>
      )}
    </div>
  );
}

function StatusTransitionGrid({
  day, locale, cancelDemoBlocked, pending, formAction,
}: {
  day: AdminRaceDayDetail;
  locale: string;
  cancelDemoBlocked: boolean;
  pending: boolean;
  formAction: (payload: FormData) => void;
}) {
  const t = useTranslations('admin.raceDayDetail');
  const tShared = useTranslations('admin.shared');

  return (
    <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-2">
      {day.allowedTransitions.map((target: RaceDayStatus) => {
        const label =
          day.status === 'closed' && target === 'on_sale'
            ? t('reopenLabel')
            : t(`statusTransitions.${target}` as 'statusTransitions.on_sale');
        const hint = t(`statusTransitionHint.${target}` as 'statusTransitionHint.on_sale', {
          minutes: day.salesCloseMinutes,
        });
        const blockerId =
          target === 'on_sale' && day.onSaleBlockReasons.length > 0
            ? 'race-day-on-sale-blockers'
            : target === 'finished' && day.finishBlockedBeforeStart
              ? 'race-day-finish-blocker'
              : null;
        const describedBy =
          [blockerId, cancelDemoBlocked ? 'race-day-status-demo-blocked' : null]
            .filter(Boolean)
            .join(' ') || undefined;

        if (target === 'finished') {
          return (
            <FinishTransitionCard
              key={target} day={day} locale={locale} label={label} hint={hint}
              describedBy={describedBy} disabled={cancelDemoBlocked} pending={pending} formAction={formAction}
            />
          );
        }

        return (
          <form key={target} action={formAction} onSubmit={guardFormSubmit(pending)} className="flex flex-col justify-between gap-3 rounded-[6px] border border-rule bg-surface p-5">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="raceDayId" value={String(day.id)} />
            <input type="hidden" name="slug" value={day.slug} />
            <input type="hidden" name="from" value={day.status} />
            <input type="hidden" name="to" value={target} />
            <p className="text-sm text-muted">{hint}</p>
            <div>
              <AdminSubmitButton
                label={label} pendingLabel={tShared('working')}
                variant={target === 'on_sale' ? 'primary' : 'quiet'}
                ariaDescribedBy={describedBy} pending={pending} disabled={cancelDemoBlocked}
              />
            </div>
          </form>
        );
      })}
    </div>
  );
}

export function RaceDayStatusPanel({
  day,
  cancelDemoBlocked = false,
}: {
  day: AdminRaceDayDetail;
  cancelDemoBlocked?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('admin.raceDayDetail');
  const tStatus = useTranslations('admin.status');
  const tShared = useTranslations('admin.shared');
  const [state, formAction, isPending] = useActionState(changeRaceDayStatusAction, INITIAL_ADMIN_ACTION_STATE);
  const summaryRef = useAdminFormFocus(state);
  const locked = day.status !== 'draft';
  const policy = locked ? day.refundPolicy : day.currentDefaultRefundPolicy;
  const hasOnSaleBlockers = day.allowedTransitions.includes('on_sale') && day.onSaleBlockReasons.length > 0;
  const hasFinishBlocker = day.allowedTransitions.includes('finished') && day.finishBlockedBeforeStart;

  return (
    <section aria-labelledby="race-day-status-heading" className="flex flex-col gap-5 border-t border-rule pt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="race-day-status-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('statusHeading')}
        </h2>
        <p className="text-base text-muted tabular-nums">
          {t('currentStatusLabel', { status: tStatus(day.status) })}
        </p>
      </div>

      <div className="border-y border-rule py-4">
        <h3 className="text-base font-semibold text-ink">{t('policyHeading')}</h3>
        <p className="rr-prose mt-1 text-sm text-muted">
          {t(locked ? 'policySaved' : 'policyPending', {
            fullHours: policy.fullBeforeHours,
            partialHours: policy.partialBeforeHours,
            percent: Math.round(policy.partialBps / 100),
          })}
        </p>
      </div>

      <FormErrorSummary title={tShared('errorSummaryTitle')} errors={state.errors} summaryRef={summaryRef} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} attemptId={state.attemptId} />

      {state.stale ? (
        <AdminStaleBox
          heading={tShared('staleHeading')}
          body={tShared('staleBody')}
          latestValues={state.latestValues}
          reloadHref={localizedPath(locale as Locale, `/admin/race-days/${day.slug}`)}
          reloadLabel={tShared('reloadPage')}
        />
      ) : null}

      {hasOnSaleBlockers ? (
        <ul
          id="race-day-on-sale-blockers"
          className="list-disc space-y-1 rounded-[6px] border border-rule bg-mist p-4 pl-8 text-sm font-medium text-ink"
        >
          {day.onSaleBlockReasons.includes('NO_PRICES') ? <li>{t('blockedNoPrices')}</li> : null}
          {day.onSaleBlockReasons.includes('PAST_CUTOFF') ? <li>{t('blockedPastCutoff')}</li> : null}
        </ul>
      ) : null}

      {hasFinishBlocker ? (
        <p
          id="race-day-finish-blocker"
          className="rounded-[6px] border border-rule bg-mist p-4 text-sm font-medium text-ink"
        >
          {t('blockedBeforeFirstRace')}
        </p>
      ) : null}

      {day.allowedTransitions.length === 0 ? (
        <p className="text-base text-muted">
          {t('statusLockedNote', { status: tStatus(day.status) })}
        </p>
      ) : (
        <>
          {cancelDemoBlocked ? (
            <DemoBlockedNote id="race-day-status-demo-blocked">{t('statusDemoBlockedNote')}</DemoBlockedNote>
          ) : null}
          <StatusTransitionGrid
            day={day}
            locale={locale}
            cancelDemoBlocked={cancelDemoBlocked}
            pending={isPending}
            formAction={formAction}
          />
        </>
      )}

      {day.status !== 'finished' ? (
        cancelDemoBlocked ? (
          <div className="border-t border-rule pt-4">
            <DemoBlockedNote>{t('cancelDemoBlockedNote')}</DemoBlockedNote>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
            <p className="text-sm text-muted">{t('cancelNote')}</p>
            <Link
              href={`/admin/race-days/${day.slug}/cancel`}
              className="rr-btn inline-flex min-h-[44px] items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-4 text-base font-medium text-finish no-underline hover:bg-finish hover:text-paper"
            >
              {day.status === 'cancelled' ? t('resumeCancelLink') : t('cancelRaceDayLink')}
            </Link>
          </div>
        )
      ) : (
        <p className="text-sm text-muted">{t('cancelNote')}</p>
      )}
    </section>
  );
}
