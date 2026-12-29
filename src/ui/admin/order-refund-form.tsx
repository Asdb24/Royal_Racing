'use client';

import { useActionState, useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { refundOrderAction } from '@/app/[locale]/admin/_actions/order-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { AdminOrderDetail } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { useAdminFormFocus } from './use-admin-form-focus';

export function OrderRefundForm({ order }: { order: AdminOrderDetail }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');
  const tShared = useTranslations('admin.shared');
  const noteId = 'order-refund-note';
  const hintId = `rr-refund-hint-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [state, formAction] = useActionState(
    refundOrderAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);

  const preview = order.refundPreview;
  const rawLatest = state.values?.expectedAmountMinor;
  const parsedLatest = rawLatest !== undefined ? Number.parseInt(rawLatest, 10) : Number.NaN;
  const expectedAmountMinor =
    Number.isInteger(parsedLatest) && parsedLatest >= 0
      ? parsedLatest
      : preview.amountMinor;
  const noteError = state.fieldErrors[noteId];

  if (preview.alreadyRefunded || !preview.canRefund) {
    return (
      <div className="flex flex-col gap-3">
        <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
        <p className="rounded-[6px] border border-rule bg-surface p-4 text-base text-muted">
          {preview.alreadyRefunded ? t('refundAlreadyDone') : t('refundUnavailable')}
        </p>
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className="flex flex-col gap-5 rounded-[6px] border border-rule bg-surface p-5"
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="orderId" value={String(order.id)} />
      <input type="hidden" name="orderCode" value={order.code} />
      <input type="hidden" name="currency" value={preview.currency} />
      <input type="hidden" name="expectedAmountMinor" value={String(expectedAmountMinor)} />

      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold text-ink tabular-nums">
          {t('refundAmountLabel', {
            amount: formatMoney(expectedAmountMinor, preview.currency, locale),
          })}
        </p>
        <p className="text-[0.9rem] text-muted">
          {preview.includesAddOns
            ? t('refundScopeWithAddOns', {
                tickets: preview.validTicketCount,
                addOns: preview.activeAddOnCount,
              })
            : t('refundScopeWithoutAddOns', {
                tickets: preview.validTicketCount,
                usedTickets: preview.usedTicketCount,
              })}
        </p>
      </div>

      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      <div className="flex flex-col gap-1.5">
        <label htmlFor={noteId} className="text-[0.9rem] font-medium text-ink">
          {t('refundNoteLabel')} *
        </label>
        <p id={hintId} className="text-[0.9rem] text-muted">
          {t('refundNoteHint')}
        </p>
        <textarea
          id={noteId}
          name="note"
          required
          rows={3}
          maxLength={500}
          defaultValue={state.values?.note ?? ''}
          aria-invalid={Boolean(noteError) || undefined}
          aria-describedby={noteError ? `${hintId} ${noteId}-error` : hintId}
          className="min-h-[96px] w-full rounded-[6px] border border-field bg-paper px-3.5 py-2.5 text-base text-ink"
        />
        {noteError ? (
          <p id={`${noteId}-error`} className="text-[0.9rem] font-medium text-finish">{noteError}</p>
        ) : null}
      </div>

      <div>
        <SubmitButton
          label={
            state.values?.amountChanged === 'true'
              ? t('refundConfirmUpdatedButton', {
                  amount: formatMoney(expectedAmountMinor, preview.currency, locale),
                })
              : t('refundSubmitButton', {
                  amount: formatMoney(expectedAmountMinor, preview.currency, locale),
                })
          }
          pendingLabel={tShared('working')}
          variant="danger"
        />
      </div>
    </form>
  );
}
