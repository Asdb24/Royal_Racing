'use client';

import { useActionState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { refundOrderAction } from '@/app/[locale]/admin/_actions/refund-order-action';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { AdminOrderDetail } from '@/modules/admin';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { AdminSubmitButton } from './admin-submit-button';
import { useAdminFormFocus } from './use-admin-form-focus';

export function OrderRefundForm({
  order,
  demoProtected = false,
}: {
  order: AdminOrderDetail;
  demoProtected?: boolean;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orderDetail');
  const tShared = useTranslations('admin.shared');
  const noteId = 'order-refund-note';
  const [state, formAction] = useActionState(
    refundOrderAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);

  const preview = state.refundPreview ?? order.refundPreview;
  const rawLatest = state.values?.expectedAmountMinor;
  const parsedLatest = rawLatest !== undefined ? Number.parseInt(rawLatest, 10) : Number.NaN;
  const expectedAmountMinor =
    state.refundPreview?.amountMinor ??
    (Number.isInteger(parsedLatest) && parsedLatest >= 0
      ? parsedLatest
      : preview.amountMinor);
  const noteError = state.fieldErrors[noteId];
  const noteLabel = t('refundNoteLabel');

  return (
    <div className="flex flex-col gap-5">
      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{ [noteId]: noteLabel }}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />

      {demoProtected ? (
        <p className="rounded-[6px] border border-field bg-mist p-4 text-base text-ink">
          {t('refundDemoProtected')}
        </p>
      ) : preview.alreadyRefunded || !preview.canRefund ? (
        <p className="rounded-[6px] border border-rule bg-surface p-4 text-base text-muted">
          {preview.alreadyRefunded ? t('refundAlreadyDone') : t('refundUnavailable')}
        </p>
      ) : (
        <form
          action={formAction}
          noValidate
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
            <p className="text-sm text-muted">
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

          {(preview.activeResaleListingCount ?? 0) > 0 ? (
            <div role="region" aria-labelledby="order-resale-warning-title" className="space-y-1 border-l-4 border-ink bg-paper px-4 py-3 text-base text-ink">
              <p id="order-resale-warning-title" className="font-semibold text-ink">
                {t('resaleWarningTitle')}
              </p>
              <p className="text-base text-ink">
                {t('resaleWarningBody', { count: preview.activeResaleListingCount ?? 0 })}
              </p>
              <Link
                href="/admin/resale"
                className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
              >
                {t('resaleWarningLink')}
              </Link>
            </div>
          ) : null}

          <Field
            id={noteId}
            label={noteLabel}
            hint={t('refundNoteHint')}
            error={noteError}
            required
          >
            <textarea
              id={noteId}
              name="note"
              required
              rows={3}
              maxLength={500}
              defaultValue={state.values?.note ?? ''}
              aria-invalid={Boolean(noteError) || undefined}
              aria-describedby={fieldDescribedBy(noteId, {
                hasHint: true,
                hasError: Boolean(noteError),
              })}
              className={`${inputClasses(Boolean(noteError))} min-h-[96px]`}
            />
          </Field>

          <div>
            <AdminSubmitButton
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
      )}
    </div>
  );
}
