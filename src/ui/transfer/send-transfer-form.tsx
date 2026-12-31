'use client';

import { useActionState, useEffect, useLayoutEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createTransferAction } from '@/app/[locale]/tickets/transfer-actions';
import {
  INITIAL_TRANSFER_FORM_STATE,
  transferEmailInputId,
  type TransferFormState,
} from '@/app/[locale]/tickets/transfer-action-types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { Button, buttonClasses } from '@/ui/button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import { useTransferExpiryHours } from './transfer-expiry';
import { useTransferFormFocus } from './use-transfer-form-focus';

export interface SendTransferFormProps {
  ticketCode: string;
  locale: Locale;
  viewerIsDemo: boolean;
  orderCode?: string;
  redirectTo?: string;
  cancelHref?: string;
  descriptionId?: string;
  onCancel?: () => void;
  onSuccess?: (message: string) => void;
  onPendingChange?: (pending: boolean) => void;
  initialState?: TransferFormState;
}

export function SendTransferForm({
  ticketCode,
  locale,
  viewerIsDemo,
  orderCode,
  redirectTo,
  cancelHref,
  descriptionId,
  onCancel,
  onSuccess,
  onPendingChange,
  initialState = INITIAL_TRANSFER_FORM_STATE,
}: SendTransferFormProps) {
  const t = useTranslations('transfer');
  const hours = useTransferExpiryHours();
  const [state, formAction, isPending] = useActionState(createTransferAction, initialState);
  const [toEmail, setToEmail] = useState(state.values.toEmail ?? '');
  const summaryRef = useTransferFormFocus(state);
  const emailInputId = transferEmailInputId(ticketCode);
  const emailError = state.fieldErrors[emailInputId];

  useLayoutEffect(() => {
    onPendingChange?.(isPending);
    return () => onPendingChange?.(false);
  }, [isPending, onPendingChange]);

  useEffect(() => {
    if (state.status === 'success' && state.message && onSuccess) {
      onSuccess(state.message);
    }
  }, [state.status, state.message, onSuccess]);

  return (
    <form
      action={formAction}
      noValidate
      onSubmit={guardFormSubmit(isPending)}
      className="flex flex-col gap-5"
    >
      <KeepEarlyInput />
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="ticketCode" value={ticketCode} />
      {orderCode ? <input type="hidden" name="orderCode" value={orderCode} /> : null}
      {redirectTo ? <input type="hidden" name="redirectTo" value={redirectTo} /> : null}

      <FormErrorSummary
        title={t('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{ [emailInputId]: t('emailLabel') }}
      />

      <p id={descriptionId} className="max-w-[60ch] text-base leading-relaxed text-ink">
        {t('recipientWillGet', { hours })}
      </p>

      {viewerIsDemo ? (
        <p className="rounded-[6px] border-l-4 border-field bg-mist px-4 py-3 text-base text-ink">
          {t('demoNote')}
        </p>
      ) : null}

      <p className="text-[max(16px,0.9rem)] text-muted">{t('requiredHint')}</p>

      <Field id={emailInputId} label={t('emailLabel')} error={emailError} required>
        <input
          id={emailInputId}
          name="toEmail"
          type="email"
          autoComplete="off"
          inputMode="email"
          spellCheck={false}
          required
          value={toEmail}
          onChange={(event) => setToEmail(event.target.value)}
          placeholder={t('emailPlaceholder')}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={fieldDescribedBy(emailInputId, { hasError: Boolean(emailError) })}
          className={inputClasses(Boolean(emailError))}
        />
      </Field>

      <div className="flex flex-wrap gap-3 pt-1">
        <SubmitButton variant="primary" pending={isPending} pendingLabel={t('sending')}>
          {t('submit')}
        </SubmitButton>
        {onCancel ? (
          <Button
            type="button"
            variant="quiet"
            aria-disabled={isPending || undefined}
            onClick={() => {
              if (!isPending) onCancel();
            }}
          >
            {t('sendCancelButton')}
          </Button>
        ) : cancelHref ? (
          <Link href={cancelHref} className={buttonClasses('quiet')}>
            {t('sendCancelButton')}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
