'use client';

import { useActionState, useEffect, useLayoutEffect } from 'react';
import { useTranslations } from 'next-intl';
import { returnTicketAction } from '@/app/[locale]/tickets/transfer-actions';
import { INITIAL_TRANSFER_FORM_STATE } from '@/app/[locale]/tickets/transfer-action-types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { Button, buttonClasses } from '@/ui/button';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import { useTransferFormFocus } from './use-transfer-form-focus';

export interface ReturnTicketFormProps {
  ticketCode: string;
  locale: Locale;
  redirectTo?: string;
  cancelHref?: string;
  descriptionId?: string;
  onCancel?: () => void;
  onReturned?: (message: string) => void;
  onPendingChange?: (pending: boolean) => void;
}

export function ReturnTicketForm({
  ticketCode,
  locale,
  redirectTo,
  cancelHref,
  descriptionId,
  onCancel,
  onReturned,
  onPendingChange,
}: ReturnTicketFormProps) {
  const t = useTranslations('transfer');
  const [state, formAction, isPending] = useActionState(
    returnTicketAction,
    INITIAL_TRANSFER_FORM_STATE,
  );
  const summaryRef = useTransferFormFocus(state);

  useLayoutEffect(() => {
    onPendingChange?.(isPending);
    return () => onPendingChange?.(false);
  }, [isPending, onPendingChange]);

  useEffect(() => {
    if (state.status === 'success' && state.message && onReturned) {
      onReturned(state.message);
    }
  }, [state.status, state.message, onReturned]);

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
      {redirectTo ? <input type="hidden" name="redirectTo" value={redirectTo} /> : null}

      <FormErrorSummary
        title={t('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />

      <p id={descriptionId} className="max-w-[60ch] text-base leading-relaxed text-ink">
        {t('returnConfirm')}
      </p>

      <div className="flex flex-wrap gap-3 pt-1">
        <SubmitButton variant="primary" pending={isPending} pendingLabel={t('returning')}>
          {t('returnConfirmButton')}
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
            {t('returnKeepButton')}
          </Button>
        ) : cancelHref ? (
          <Link href={cancelHref} className={buttonClasses('quiet')}>
            {t('returnKeepButton')}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
