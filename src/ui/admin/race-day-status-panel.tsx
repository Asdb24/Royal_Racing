'use client';

import { useActionState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { changeRaceDayStatusAction } from '@/app/[locale]/admin/_actions/race-day-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminRaceDayDetail, RaceDayStatus } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { useAdminFormFocus } from './use-admin-form-focus';

export function RaceDayStatusPanel({ day }: { day: AdminRaceDayDetail }) {
  const locale = useLocale();
  const t = useTranslations('admin.raceDayDetail');
  const tStatus = useTranslations('admin.status');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    changeRaceDayStatusAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);

  const locked = day.status !== 'draft';
  const policy = locked ? day.refundPolicy : day.currentDefaultRefundPolicy;

  return (
    <section
      aria-labelledby="race-day-status-heading"
      className="flex flex-col gap-5 border-t border-rule pt-8"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="race-day-status-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('statusHeading')}
        </h2>
        <p className="text-[0.9rem] text-muted tabular-nums">
          {t('currentStatusLabel', { status: tStatus(day.status) })}
          {' · '}
          {t('statusVersionLabel', { version: day.version })}
        </p>
      </div>

      <div className="border-y border-rule py-4">
        <h3 className="text-base font-semibold text-ink">{t('policyHeading')}</h3>
        <p className="rr-prose mt-1 text-[0.9rem] text-muted">
          {t(locked ? 'policySaved' : 'policyPending', {
            fullHours: policy.fullBeforeHours,
            partialHours: policy.partialBeforeHours,
            percent: Math.round(policy.partialBps / 100),
          })}
        </p>
      </div>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {state.stale ? (
        <div>
          <a
            href={localizedPath(locale as Locale, `/admin/race-days/${day.slug}`)}
            className={buttonClasses('quiet')}
          >
            {tShared('reloadPage')}
          </a>
        </div>
      ) : null}

      {day.allowedTransitions.includes('on_sale') && day.onSaleBlockReasons.length > 0 ? (
        <ul
          id="race-day-on-sale-blockers"
          className="list-disc space-y-1 pl-5 text-[0.9rem] font-medium text-finish"
        >
          {day.onSaleBlockReasons.includes('NO_PRICES') ? <li>{t('blockedNoPrices')}</li> : null}
          {day.onSaleBlockReasons.includes('PAST_CUTOFF') ? <li>{t('blockedPastCutoff')}</li> : null}
        </ul>
      ) : null}

      {day.allowedTransitions.includes('finished') && day.finishBlockedBeforeStart ? (
        <p className="text-[0.9rem] font-medium text-finish">{t('blockedBeforeFirstRace')}</p>
      ) : null}

      {day.allowedTransitions.length === 0 ? (
        <p className="text-base text-muted">
          {t('statusLockedNote', { status: tStatus(day.status) })}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-2">
          {day.allowedTransitions.map((target: RaceDayStatus) => {
            const label =
              day.status === 'closed' && target === 'on_sale'
                ? t('reopenLabel')
                : t(`statusTransitions.${target}` as 'statusTransitions.on_sale');
            const hint = t(`statusTransitionHint.${target}` as 'statusTransitionHint.on_sale', {
              minutes: day.salesCloseMinutes,
            });
            return (
              <form
                key={target}
                action={formAction}
                className="flex flex-col justify-between gap-3 rounded-[6px] border border-rule bg-surface p-5"
              >
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="raceDayId" value={String(day.id)} />
                <input type="hidden" name="slug" value={day.slug} />
                <input type="hidden" name="from" value={day.status} />
                <input type="hidden" name="to" value={target} />
                <p className="text-[0.9rem] text-muted">{hint}</p>
                <div>
                  <SubmitButton
                    label={label}
                    pendingLabel={tShared('working')}
                    variant={
                      target === 'on_sale'
                        ? 'primary'
                        : target === 'finished'
                          ? 'danger'
                          : 'quiet'
                    }
                    className={
                      target === 'on_sale' && day.onSaleBlockReasons.length > 0
                        ? 'min-h-[48px]'
                        : undefined
                    }
                  />
                </div>
              </form>
            );
          })}
        </div>
      )}

      {day.status !== 'finished' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
          <p className="text-[0.9rem] text-muted">{t('cancelNote')}</p>
          <Link
            href={`/admin/race-days/${day.slug}/cancel`}
            className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-4 text-base font-medium text-finish no-underline hover:bg-finish hover:text-paper"
          >
            {day.status === 'cancelled' ? t('resumeCancelLink') : t('cancelRaceDayLink')}
          </Link>
        </div>
      ) : (
        <p className="text-[0.9rem] text-muted">{t('cancelNote')}</p>
      )}
    </section>
  );
}
