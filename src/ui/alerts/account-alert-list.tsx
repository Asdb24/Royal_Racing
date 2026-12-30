'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_ALERT_FORM_STATE } from '@/app/[locale]/alerts/action-types';
import { deleteRaceAlertFormAction } from '@/app/[locale]/alerts/form-actions';
import type { Locale } from '@/i18n/routing';
import type { RaceAlertView } from '@/modules/alerts';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { AccountAlertRow } from './account-alert-row';

/** Holds the answer to a removal, because the removed row itself disappears with the next page data. */
export function AccountAlertList({
  alerts,
  emailVerified,
  locale,
}: {
  alerts: readonly RaceAlertView[];
  emailVerified: boolean;
  locale: Locale;
}) {
  const t = useTranslations('alerts');
  const [state, removeAction, isRemoving] = useActionState(
    deleteRaceAlertFormAction,
    INITIAL_ALERT_FORM_STATE,
  );
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const errors = state.status === 'error' && state.errorCode ? [{ message: t(`errors.${state.errorCode}`) }] : [];

  useEffect(() => {
    if (state.status === 'error') summaryRef.current?.focus();
  }, [state]);

  return (
    <div className="mt-4 space-y-4">
      <FormErrorSummary title={t('errorSummaryTitle')} errors={errors} summaryRef={summaryRef} />
      <FormStatusBanner
        message={state.status === 'removed' ? t('removedMessage') : undefined}
        attemptId={state.attemptId}
      />
      {alerts.length === 0 ? (
        <p className="text-base text-muted">{t('emptyBody')}</p>
      ) : (
        <ul className="list-none divide-y divide-rule border-y border-rule p-0">
          {alerts.map((alert) => (
            <AccountAlertRow
              key={alert.id}
              alert={alert}
              emailVerified={emailVerified}
              locale={locale}
              removeAction={removeAction}
              isRemoving={isRemoving}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
