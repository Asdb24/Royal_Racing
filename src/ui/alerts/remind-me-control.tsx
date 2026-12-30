'use client';

import { useActionState, useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_ALERT_FORM_STATE, type AlertFormState } from '@/app/[locale]/alerts/action-types';
import { remindMeFormAction } from '@/app/[locale]/alerts/form-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { RaceAlertFlags } from '@/modules/alerts';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';

export interface RemindMeControlProps {
  targetKind: 'race_day' | 'race_series';
  targetId: number;
  targetLabel: string;
  returnPath: string;
  locale: Locale;
  initialAlert: { id: number; flags: RaceAlertFlags } | null;
}

function RemindMeFlagsForm({
  targetKind,
  targetId,
  returnPath,
  locale,
  state,
  isPending,
  formAction,
  defaultFlags,
  isExisting,
  summaryRef,
}: {
  targetKind: 'race_day' | 'race_series';
  targetId: number;
  returnPath: string;
  locale: Locale;
  state: AlertFormState;
  isPending: boolean;
  formAction: (payload: FormData) => void;
  defaultFlags: RaceAlertFlags;
  isExisting: boolean;
  summaryRef: React.RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations('alerts');
  const idPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const errors = state.status === 'error' && state.errorCode
    ? [{ message: t(`errors.${state.errorCode}`) }]
    : [];

  return (
    <form
      key={state.attemptId}
      action={formAction}
      noValidate
      onSubmit={guardFormSubmit(isPending)}
      className="space-y-4"
    >
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="returnPath" value={returnPath} />
      <input
        type="hidden"
        name={targetKind === 'race_day' ? 'raceDayId' : 'raceSeriesId'}
        value={String(targetId)}
      />

      <FormErrorSummary title={t('errorSummaryTitle')} errors={errors} summaryRef={summaryRef} />
      {state.errorCode === 'ALERT_LIMIT_EXCEEDED' ? (
        <Link href="/account#alerts" className={buttonClasses('quiet')}>
          {t('accountManageLink')}
        </Link>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="text-base font-semibold text-ink">{t('chooseTriggersLegend')}</legend>
        {(
          [
            ['notifyOnSale', defaultFlags.notifyOnSale],
            ['notifyDateConfirmed', defaultFlags.notifyDateConfirmed],
            ['notifyTimeChanged', defaultFlags.notifyTimeChanged],
          ] as const
        ).map(([name, checked]) => (
          <label
            key={name}
            htmlFor={`${idPrefix}-${name}`}
            className="flex min-h-[44px] cursor-pointer items-center gap-3 text-base text-ink"
          >
            <input
              id={`${idPrefix}-${name}`}
              type="checkbox"
              name={name}
              value="1"
              defaultChecked={checked}
              className="h-5 w-5 shrink-0 accent-turf"
            />
            <span>{t(name)}</span>
          </label>
        ))}
      </fieldset>

      <div className="flex flex-wrap gap-3">
        <SubmitButton pending={isPending}>
          {isExisting ? t('updateButton') : t('saveButton')}
        </SubmitButton>
      </div>
    </form>
  );
}

export function RemindMeControl({
  targetKind,
  targetId,
  targetLabel,
  returnPath,
  locale,
  initialAlert,
}: RemindMeControlProps) {
  const t = useTranslations('alerts');
  const labelId = `${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-target`;
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const summaryElRef = useRef<HTMLElement | null>(null);
  const errorSummaryRef = useRef<HTMLDivElement | null>(null);
  const seedFlags = initialAlert?.flags ?? {
    notifyOnSale: true,
    notifyDateConfirmed: true,
    notifyTimeChanged: true,
  };
  const [state, formAction, isPending] = useActionState(remindMeFormAction, {
    ...INITIAL_ALERT_FORM_STATE,
    alertId: initialAlert?.id ?? null,
    flags: seedFlags,
  });

  const activeAlertId = state.attemptId > 0 ? state.alertId : (initialAlert?.id ?? null);
  const statusMsg =
    state.status === 'removed'
      ? t('removedMessage')
      : state.status === 'saved'
        ? t('savedMessage')
        : undefined;

  useEffect(() => {
    if (state.status === 'error' && detailsRef.current) {
      detailsRef.current.open = true;
    }
  }, [state.attemptId, state.status]);

  useEffect(() => {
    if (state.status === 'error') errorSummaryRef.current?.focus();
  }, [state]);

  function onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key === 'Escape' && detailsRef.current?.open) {
      event.preventDefault();
      detailsRef.current.open = false;
      summaryElRef.current?.focus();
    }
  }

  return (
    <div className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p id={labelId} className="text-base font-medium text-ink">{targetLabel}</p>
          {activeAlertId !== null ? (
            <p className="text-[max(16px,0.9rem)] font-medium text-turf">{t('reminderActiveBadge')}</p>
          ) : null}
        </div>
        <details
          ref={detailsRef}
          onKeyDown={onKeyDown}
          className="w-full min-[640px]:w-auto"
        >
          <summary
            ref={summaryElRef}
            aria-describedby={labelId}
            className={`${buttonClasses(activeAlertId !== null ? 'quiet' : 'primary')} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
          >
            {activeAlertId !== null ? t('manageReminderButton') : t('remindMeButton')}
          </summary>
          <div className="mt-3 space-y-4 rounded-[6px] border border-rule bg-surface p-5">
            <p className="max-w-[60ch] text-base text-muted">{t('whatWillBeSent')}</p>
            <RemindMeFlagsForm
              targetKind={targetKind}
              targetId={targetId}
              returnPath={returnPath}
              locale={locale}
              state={state}
              isPending={isPending}
              formAction={formAction}
              defaultFlags={state.attemptId > 0 ? state.flags : seedFlags}
              isExisting={activeAlertId !== null}
              summaryRef={errorSummaryRef}
            />
            {activeAlertId !== null ? (
              <form
                action={formAction}
                onSubmit={guardFormSubmit(isPending)}
                className="border-t border-rule pt-3"
              >
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="returnPath" value={returnPath} />
                <input type="hidden" name="intent" value="remove" />
                <input type="hidden" name="alertId" value={String(activeAlertId)} />
                <SubmitButton variant="quiet" pending={isPending}>
                  {t('removeButton')}
                </SubmitButton>
              </form>
            ) : null}
          </div>
        </details>
      </div>
      <FormStatusBanner
        message={statusMsg}
        attemptId={state.attemptId}
      />
    </div>
  );
}
