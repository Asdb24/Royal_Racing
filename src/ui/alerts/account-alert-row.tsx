'use client';

import { useActionState, useEffect, useId, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_ALERT_FORM_STATE } from '@/app/[locale]/alerts/action-types';
import { updateRaceAlertFormAction } from '@/app/[locale]/alerts/form-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import type { RaceAlertView } from '@/modules/alerts';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';

export function AccountAlertRow({
  alert,
  emailVerified,
  locale,
  removeAction,
  isRemoving,
}: {
  alert: RaceAlertView;
  emailVerified: boolean;
  locale: Locale;
  removeAction: (payload: FormData) => void;
  isRemoving: boolean;
}) {
  const t = useTranslations('alerts');
  const idPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const seedFlags = {
    notifyOnSale: alert.notifyOnSale,
    notifyDateConfirmed: alert.notifyDateConfirmed,
    notifyTimeChanged: alert.notifyTimeChanged,
  };
  const [updState, updAction, isUpdating] = useActionState(updateRaceAlertFormAction, {
    ...INITIAL_ALERT_FORM_STATE,
    alertId: alert.id,
    flags: seedFlags,
  });
  const summaryRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (updState.status === 'error') summaryRef.current?.focus();
  }, [updState]);

  const venueName =
    locale === 'ja' ? (alert.venueNameJa ?? alert.venueNameEn ?? '') : (alert.venueNameEn ?? '');
  const seriesName =
    locale === 'ja' ? (alert.seriesNameJa ?? alert.seriesNameEn ?? '') : (alert.seriesNameEn ?? '');
  const title =
    alert.targetKind === 'race_day' && alert.onDate
      ? t('targetRaceDay', { date: formatRaceDate(alert.onDate, locale), venue: venueName })
      : t('targetRaceSeries', { name: seriesName });
  const activeFlags = updState.attemptId > 0 ? updState.flags : seedFlags;
  const errors = updState.status === 'error' && updState.errorCode ? [{ message: t(`errors.${updState.errorCode}`) }] : [];
  const isBusy = isUpdating || isRemoving;

  return (
    <li className="space-y-4 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[1.1rem] font-semibold text-ink">
          {alert.targetKind === 'race_day' && alert.raceDaySlug ? (
            <Link
              href={`/race-days/${alert.raceDaySlug}`}
              className="underline underline-offset-4 hover:text-turf"
            >
              {title}
            </Link>
          ) : (
            title
          )}
        </h3>
      </div>

      <FormErrorSummary title={t('errorSummaryTitle')} errors={errors} summaryRef={summaryRef} />
      <FormStatusBanner
        message={updState.status === 'saved' ? t('savedMessage') : undefined}
        attemptId={updState.attemptId}
      />

      {emailVerified ? (
        <form
          key={updState.attemptId}
          action={updAction}
          noValidate
          onSubmit={guardFormSubmit(isBusy)}
          className="space-y-3"
        >
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="alertId" value={String(alert.id)} />
          <input type="hidden" name="returnPath" value="/account" />
          <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
            <legend className="sr-only">{t('chooseTriggersLegend')}</legend>
            {(
              [
                ['notifyOnSale', activeFlags.notifyOnSale],
                ['notifyDateConfirmed', activeFlags.notifyDateConfirmed],
                ['notifyTimeChanged', activeFlags.notifyTimeChanged],
              ] as const
            ).map(([name, checked]) => (
              <label
                key={name}
                htmlFor={`${idPrefix}-${name}`}
                className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-base text-ink"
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
            <SubmitButton variant="quiet" pending={isBusy}>
              {t('updateButton')}
            </SubmitButton>
          </div>
        </form>
      ) : (
        <div className="space-y-2">
          <p className="text-base text-muted">{t('unverifiedHint')}</p>
          <Link href="/verify" className={buttonClasses('quiet')}>
            {t('unverifiedLink')}
          </Link>
        </div>
      )}

      <form action={removeAction} onSubmit={guardFormSubmit(isBusy)}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="alertId" value={String(alert.id)} />
        <input type="hidden" name="returnPath" value="/account" />
        <SubmitButton variant="quiet" pending={isBusy}>
          {t('stopButton')}
          {' '}
          <span className="sr-only">{title}</span>
        </SubmitButton>
      </form>
    </li>
  );
}
