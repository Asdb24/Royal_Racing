'use client';

import { useActionState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { recallTransferAction } from '@/app/[locale]/tickets/transfer-actions';
import { INITIAL_TRANSFER_FORM_STATE } from '@/app/[locale]/tickets/transfer-action-types';
import type { Locale } from '@/i18n/routing';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import { formatTransferDateTime } from './format-transfer-time';
import { useTransferFormFocus } from './use-transfer-form-focus';

export interface RecallTransferFormProps {
  transferId: number;
  toEmailMasked: string;
  expiresAt: Date | string;
  venueTimezone: string;
  locale: Locale;
  orderCode?: string;
  redirectTo?: string;
  onRecalled?: (message: string) => void;
}

export function RecallTransferForm({
  transferId,
  toEmailMasked,
  expiresAt,
  venueTimezone,
  locale,
  orderCode,
  redirectTo,
  onRecalled,
}: RecallTransferFormProps) {
  const t = useTranslations('transfer');
  const [state, formAction, isPending] = useActionState(
    recallTransferAction,
    INITIAL_TRANSFER_FORM_STATE,
  );
  const summaryRef = useTransferFormFocus(state);
  const expiryText = formatTransferDateTime(expiresAt, venueTimezone, locale);

  useEffect(() => {
    if (state.status === 'success' && state.message && onRecalled) {
      onRecalled(state.message);
    }
  }, [state.status, state.message, onRecalled]);

  return (
    <div className="space-y-2 border-t border-rule pt-4">
      <p className="text-base font-semibold text-ink">
        {t('pendingInfo', { email: toEmailMasked, time: expiryText })}
      </p>
      <p className="max-w-[60ch] text-[max(16px,0.9rem)] text-muted">
        {t('recallConsequence')}
      </p>
      <form
        action={formAction}
        noValidate
        onSubmit={guardFormSubmit(isPending)}
        className="flex flex-col gap-3 pt-1"
      >
        <KeepEarlyInput />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="transferId" value={String(transferId)} />
        {orderCode ? <input type="hidden" name="orderCode" value={orderCode} /> : null}
        {redirectTo ? <input type="hidden" name="redirectTo" value={redirectTo} /> : null}
        <FormErrorSummary
          title={t('errorSummaryTitle')}
          errors={state.errors}
          summaryRef={summaryRef}
        />
        <div>
          <SubmitButton variant="quiet" pending={isPending} pendingLabel={t('recalling')}>
            {t('recall')}
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}
