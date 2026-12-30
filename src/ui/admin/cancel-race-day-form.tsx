'use client';

import { useActionState, useState, useSyncExternalStore, type RefObject } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { cancelRaceDayAction } from '@/app/[locale]/admin/_actions/cancel-race-day-action';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { CancelRaceDayCurrencyTotal, CancelRaceDayPreview } from '@/modules/admin';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { AdminSubmitButton } from './admin-submit-button';
import { useAdminFormFocus } from './use-admin-form-focus';

const SUBSCRIBE_NOOP = () => () => {};
const GET_CLIENT_MOUNTED = () => true;
const GET_SERVER_MOUNTED = () => false;

export function serializeExpectedTotals(
  totals: readonly CancelRaceDayCurrencyTotal[],
): string {
  return [...totals]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((row) => `${row.currency}:${row.amountMinor}`)
    .join(',');
}

function CancelPreviewSection({ preview }: { preview: CancelRaceDayPreview }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.cancelRaceDay');

  return (
    <section aria-labelledby="cancel-preview-heading" className="border-t border-rule pt-6">
      <h2 id="cancel-preview-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('previewHeading')}
      </h2>

      {preview.isResuming ? (
        <p className="mt-3 rounded-[6px] border border-ink bg-mist p-4 text-base font-medium text-ink">
          {t('resumeNotice')}
        </p>
      ) : null}

      <dl className="mt-4 divide-y divide-rule border-y border-rule">
        <div className="flex items-center justify-between gap-4 py-3 text-base"><dt className="text-muted">{t('pendingOrdersLabel')}</dt><dd className="font-semibold text-ink tabular-nums">{preview.pendingOrders}</dd></div>
        <div className="flex items-center justify-between gap-4 py-3 text-base"><dt className="text-muted">{t('refundableOrdersLabel')}</dt><dd className="font-semibold text-ink tabular-nums">{preview.refundableOrders}</dd></div>
        <div className="flex items-center justify-between gap-4 py-3 text-base"><dt className="text-muted">{t('refundableTicketsLabel')}</dt><dd className="font-semibold text-ink tabular-nums">{preview.refundableTickets}</dd></div>
        <div className="flex items-center justify-between gap-4 py-3 text-base"><dt className="text-muted">{t('activeAddOnsLabel')}</dt><dd className="font-semibold text-ink tabular-nums">{preview.activeAddOns}</dd></div>
      </dl>

      {preview.totalsByCurrency.length > 0 ? (
        <div className="mt-4 rounded-[6px] border border-rule bg-surface p-4">
          <h3 className="text-base font-semibold text-ink">{t('totalsHeading')}</h3>
          <ul className="mt-2 list-none space-y-1 p-0 text-base tabular-nums">
            {preview.totalsByCurrency.map((row) => (
              <li key={row.currency} className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-muted">
                  {t('currencyTotalRow', {
                    currency: row.currency,
                    orders: row.orderCount,
                    tickets: row.ticketCount,
                  })}
                </span>
                <span className="font-semibold text-ink">
                  {formatMoney(row.amountMinor, row.currency, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function CancelIncompleteBanner({
  heading,
  message,
  bannerRef,
}: {
  heading: string;
  message?: string;
  bannerRef?: RefObject<HTMLDivElement | null>;
}) {
  const mounted = useSyncExternalStore(
    SUBSCRIBE_NOOP,
    GET_CLIENT_MOUNTED,
    GET_SERVER_MOUNTED,
  );
  const [initialMessage] = useState(message);
  const active = Boolean(message);
  const silenceLive = mounted && active && message !== initialMessage;

  return (
    <div
      ref={bannerRef}
      data-rr-form-warning=""
      tabIndex={-1}
      role="alert"
      aria-live={silenceLive ? 'off' : 'assertive'}
      aria-atomic="true"
      className={active ? 'rounded-[6px] border-2 border-finish bg-surface p-4 text-ink' : 'sr-only'}
    >
      {active ? (
        <>
          <p className="flex items-start gap-2 font-semibold text-finish">
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="mt-[0.2em] h-4 w-4 shrink-0 fill-none stroke-current"
              strokeWidth="1.75"
            >
              <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
              <path d="M8 6v4" strokeLinecap="round" />
              <circle cx="8" cy="11.7" r="0.6" className="fill-current stroke-none" />
            </svg>
            <span>{heading}</span>
          </p>
          <p className="mt-2 text-base text-ink">{message}</p>
        </>
      ) : null}
    </div>
  );
}

export function CancelRaceDayForm({
  preview,
  demoBlocked = false,
  showDemoNotice = true,
}: {
  preview: CancelRaceDayPreview;
  demoBlocked?: boolean;
  showDemoNotice?: boolean;
}) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.cancelRaceDay');
  const tShared = useTranslations('admin.shared');
  const confirmId = 'cancel-venue-confirm';
  const noteId = 'cancel-race-day-note';
  const [state, formAction] = useActionState(
    cancelRaceDayAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);
  const confirmError = state.fieldErrors[confirmId];
  const noteError = state.fieldErrors[noteId];

  const activePreview: CancelRaceDayPreview = state.cancelPreview
    ? { ...preview, ...state.cancelPreview }
    : preview;
  const expectedTotals = serializeExpectedTotals(activePreview.totalsByCurrency);

  const expectedVenueName =
    locale === 'ja' && preview.venue.nameJa ? preview.venue.nameJa : preview.venue.nameEn;

  const confirmLabel = t('confirmLabel', { venue: expectedVenueName });
  const noteLabel = t('noteLabel');
  const submitLabel = preview.isResuming
    ? t('resumeButton')
    : state.values?.previewChanged === 'true'
      ? t('confirmUpdatedButton')
      : t('submitButton');

  return (
    <div className="flex flex-col gap-6">
      <CancelPreviewSection preview={activePreview} />
      <FormErrorSummary
        title={tShared('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{ [confirmId]: confirmLabel, [noteId]: noteLabel }}
      />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      <CancelIncompleteBanner
        heading={t('cancelIncompleteHeading')}
        message={state.status === 'warning' ? state.message : undefined}
      />

      {demoBlocked ? (
        showDemoNotice ? (
          <p className="rounded-[6px] border border-field bg-mist p-4 text-base text-ink">
            {t('demoBlockedRealOrders')}
          </p>
        ) : null
      ) : !preview.canCancel ? (
        <p className="rounded-[6px] border border-rule bg-surface p-4 text-base text-muted">
          {preview.raceDay.status === 'cancelled'
            ? t('alreadyCancelledDone')
            : t('alreadyFinishedNote')}
        </p>
      ) : (
        <form
          action={formAction}
          noValidate
          className="flex flex-col gap-5 rounded-[6px] border border-rule bg-surface p-5"
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="raceDayId" value={String(preview.raceDay.id)} />
          <input type="hidden" name="slug" value={preview.raceDay.slug} />
          <input type="hidden" name="expectedPendingOrders" value={String(activePreview.pendingOrders)} />
          <input type="hidden" name="expectedRefundableOrders" value={String(activePreview.refundableOrders)} />
          <input type="hidden" name="expectedTotals" value={expectedTotals} />

          <Field
            id={confirmId}
            label={confirmLabel}
            hint={t('confirmHint', { venue: expectedVenueName })}
            error={confirmError}
            required
          >
            <input
              id={confirmId}
              type="text"
              name="confirmVenueName"
              required
              autoComplete="off"
              defaultValue={state.values?.confirmVenueName ?? ''}
              aria-invalid={Boolean(confirmError) || undefined}
              aria-describedby={fieldDescribedBy(confirmId, {
                hasHint: true,
                hasError: Boolean(confirmError),
              })}
              className={inputClasses(Boolean(confirmError))}
            />
          </Field>

          <Field
            id={noteId}
            label={noteLabel}
            hint={t('noteHint')}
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
              label={submitLabel}
              pendingLabel={tShared('working')}
              variant="danger"
            />
          </div>
        </form>
      )}
    </div>
  );
}
