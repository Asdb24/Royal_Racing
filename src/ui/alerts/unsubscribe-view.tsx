'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_ALERT_FORM_STATE } from '@/app/[locale]/alerts/action-types';
import { unsubscribeAlertFormAction } from '@/app/[locale]/alerts/form-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import type { UnsubscribePreview } from '@/modules/alerts';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';

export interface UnsubscribeViewProps {
  token: string;
  preview: UnsubscribePreview | null;
  locale: Locale;
}

function formatTargetLabel(
  preview: UnsubscribePreview,
  locale: Locale,
  t: ReturnType<typeof useTranslations<'alerts'>>,
): string {
  if (preview.targetKind === 'race_day' && preview.onDate) {
    const venue =
      locale === 'ja' ? (preview.venueNameJa ?? preview.venueNameEn ?? '') : (preview.venueNameEn ?? '');
    return t('targetRaceDay', { date: formatRaceDate(preview.onDate, locale), venue });
  }
  const series =
    locale === 'ja' ? (preview.seriesNameJa ?? preview.seriesNameEn ?? '') : (preview.seriesNameEn ?? '');
  return t('targetRaceSeries', { name: series });
}

export function UnsubscribeView({ token, preview, locale }: UnsubscribeViewProps) {
  const t = useTranslations('alerts');
  const [state, formAction, isPending] = useActionState(
    unsubscribeAlertFormAction,
    INITIAL_ALERT_FORM_STATE,
  );
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (state.status === 'error') summaryRef.current?.focus();
    else if (state.status === 'removed') doneHeadingRef.current?.focus();
  }, [state]);

  if (state.status === 'removed') {
    return (
      <section className="mx-auto max-w-[600px] space-y-5 rounded-[8px] border border-ink bg-surface p-6 min-[640px]:p-8">
        <h1 ref={doneHeadingRef} tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.2rem)] font-semibold text-ink">
          {t('unsubscribe.doneTitle')}
        </h1>
        <FormStatusBanner message={t('unsubscribe.doneBody')} attemptId={state.attemptId} />
        <div className="flex flex-wrap gap-3">
          <Link href="/account#alerts" className={buttonClasses('primary')}>
            {t('unsubscribe.manageInAccount')}
          </Link>
          <Link href="/" className={buttonClasses('quiet')}>
            {t('unsubscribe.backHome')}
          </Link>
        </div>
      </section>
    );
  }

  if (!preview || (state.status === 'error' && state.errorCode === 'INVALID_TOKEN')) {
    return (
      <section className="mx-auto max-w-[600px] space-y-5 rounded-[8px] border border-rule bg-surface p-6 min-[640px]:p-8">
        <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.2rem)] font-semibold text-ink">
          {t('unsubscribe.heading')}
        </h1>
        <FormErrorSummary
          title={t('errorSummaryTitle')}
          errors={[{ message: t('unsubscribe.invalidToken') }]}
          summaryRef={summaryRef}
        />
        <p className="text-base text-muted">{t('unsubscribe.invalidWhatNext')}</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/account#alerts" className={buttonClasses('primary')}>
            {t('unsubscribe.manageInAccount')}
          </Link>
          <Link href="/" className={buttonClasses('quiet')}>
            {t('unsubscribe.backHome')}
          </Link>
        </div>
      </section>
    );
  }

  if (preview.status === 'already_removed') {
    return (
      <section className="mx-auto max-w-[600px] space-y-5 rounded-[8px] border border-rule bg-surface p-6 min-[640px]:p-8">
        <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.2rem)] font-semibold text-ink">
          {t('unsubscribe.doneTitle')}
        </h1>
        <p className="text-base text-ink">{t('unsubscribe.alreadyRemoved')}</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/account#alerts" className={buttonClasses('primary')}>
            {t('unsubscribe.manageInAccount')}
          </Link>
          <Link href="/" className={buttonClasses('quiet')}>
            {t('unsubscribe.backHome')}
          </Link>
        </div>
      </section>
    );
  }

  const targetText = formatTargetLabel(preview, locale, t);
  const retryErrors =
    state.status === 'error'
      ? [{ message: state.errorCode ? t(`errors.${state.errorCode}`) : t('unsubscribe.invalidToken') }]
      : [];

  return (
    <section className="mx-auto max-w-[600px] space-y-5 rounded-[8px] border border-rule bg-surface p-6 min-[640px]:p-8">
      <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.2rem)] font-semibold text-ink">
        {t('unsubscribe.heading')}
      </h1>
      <FormErrorSummary
        title={t('errorSummaryTitle')}
        errors={retryErrors}
        summaryRef={summaryRef}
      />
      <p className="text-base font-medium text-ink">
        {t('unsubscribe.stoppingTarget', { target: targetText })}
      </p>
      <p className="text-base text-muted">{t('unsubscribe.nothingChangesNote')}</p>
      <form
        action={formAction}
        onSubmit={guardFormSubmit(isPending)}
        className="flex flex-wrap gap-3 pt-2"
      >
        <KeepEarlyInput />
        <input type="hidden" name="token" value={token} />
        <SubmitButton pending={isPending} pendingLabel={t('unsubscribe.stoppingButton')}>
          {t('unsubscribe.confirmButton')}
        </SubmitButton>
        <Link href="/account#alerts" className={buttonClasses('quiet')}>
          {t('unsubscribe.manageInAccount')}
        </Link>
      </form>
    </section>
  );
}
