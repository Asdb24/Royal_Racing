'use client';

import { useActionState, useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { cancelRaceDayAction } from '@/app/[locale]/admin/_actions/order-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { CancelRaceDayPreview } from '@/modules/admin';
import { SubmitButton } from '@/ui/account/submit-button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { useAdminFormFocus } from './use-admin-form-focus';

function CancelPreviewSection({ preview }: { preview: CancelRaceDayPreview }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.cancelRaceDay');

  return (
    <section aria-labelledby="cancel-preview-heading" className="border-t border-rule pt-6">
      <h2 id="cancel-preview-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('previewHeading')}
      </h2>

      {preview.isResuming ? (
        <p className="mt-3 rounded-[6px] border-2 border-finish bg-surface p-4 text-base font-medium text-finish">
          {t('resumeNotice')}
        </p>
      ) : null}

      <dl className="mt-4 divide-y divide-rule border-y border-rule">
        <div className="flex items-center justify-between gap-4 py-3 text-base">
          <dt className="text-muted">{t('pendingOrdersLabel')}</dt>
          <dd className="font-semibold text-ink tabular-nums">{preview.pendingOrders}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 py-3 text-base">
          <dt className="text-muted">{t('refundableOrdersLabel')}</dt>
          <dd className="font-semibold text-ink tabular-nums">{preview.refundableOrders}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 py-3 text-base">
          <dt className="text-muted">{t('refundableTicketsLabel')}</dt>
          <dd className="font-semibold text-ink tabular-nums">{preview.refundableTickets}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 py-3 text-base">
          <dt className="text-muted">{t('activeAddOnsLabel')}</dt>
          <dd className="font-semibold text-ink tabular-nums">{preview.activeAddOns}</dd>
        </div>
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
  message: string;
  bannerRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={bannerRef}
      tabIndex={-1}
      role="alert"
      className="rounded-[6px] border-2 border-finish bg-surface p-4 text-ink"
    >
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
    </div>
  );
}

export function CancelRaceDayForm({ preview }: { preview: CancelRaceDayPreview }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.cancelRaceDay');
  const tShared = useTranslations('admin.shared');
  const confirmId = 'cancel-venue-confirm';
  const noteId = 'cancel-race-day-note';
  const confirmHintId = `rr-cancel-confirm-hint-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const noteHintId = `rr-cancel-note-hint-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [state, formAction] = useActionState(
    cancelRaceDayAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const summaryRef = useAdminFormFocus(state);
  const confirmError = state.fieldErrors[confirmId];
  const noteError = state.fieldErrors[noteId];

  const expectedVenueName =
    locale === 'ja' && preview.venue.nameJa ? preview.venue.nameJa : preview.venue.nameEn;

  return (
    <div className="flex flex-col gap-6">
      <CancelPreviewSection preview={preview} />
      <FormStatusBanner message={state.status === 'success' ? state.message : undefined} />
      {state.status === 'warning' && state.message ? (
        <CancelIncompleteBanner
          heading={t('cancelIncompleteHeading')}
          message={state.message}
          bannerRef={summaryRef}
        />
      ) : null}

      {!preview.canCancel ? (
        <p className="rounded-[6px] border border-rule bg-surface p-4 text-base text-muted">
          {preview.raceDay.status === 'cancelled'
            ? t('alreadyCancelledDone')
            : t('alreadyFinishedNote')}
        </p>
      ) : (
        <form
          action={formAction}
          className="flex flex-col gap-5 rounded-[6px] border border-rule bg-surface p-5"
        >
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="raceDayId" value={String(preview.raceDay.id)} />
          <input type="hidden" name="slug" value={preview.raceDay.slug} />

          <FormErrorSummary
            title={tShared('errorSummaryTitle')}
            errors={state.errors}
            summaryRef={state.status === 'error' ? summaryRef : undefined}
          />

          <div className="flex flex-col gap-1.5">
            <label htmlFor={confirmId} className="text-[0.9rem] font-medium text-ink">
              {t('confirmLabel', { venue: expectedVenueName })} *
            </label>
            <p id={confirmHintId} className="text-[0.9rem] text-muted">
              {t('confirmHint', { venue: expectedVenueName })}
            </p>
            <input
              id={confirmId}
              type="text"
              name="confirmVenueName"
              required
              autoComplete="off"
              defaultValue={state.values?.confirmVenueName ?? ''}
              aria-invalid={Boolean(confirmError) || undefined}
              aria-describedby={confirmError ? `${confirmHintId} ${confirmId}-error` : confirmHintId}
              className="min-h-[48px] w-full rounded-[6px] border border-field bg-paper px-3.5 text-base text-ink"
            />
            {confirmError ? (
              <p id={`${confirmId}-error`} className="text-[0.9rem] font-medium text-finish">
                {confirmError}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-[0.9rem] font-medium text-ink">
              {t('noteLabel')} *
            </label>
            <p id={noteHintId} className="text-[0.9rem] text-muted">
              {t('noteHint')}
            </p>
            <textarea
              id={noteId}
              name="note"
              required
              rows={3}
              maxLength={500}
              defaultValue={state.values?.note ?? ''}
              aria-invalid={Boolean(noteError) || undefined}
              aria-describedby={noteError ? `${noteHintId} ${noteId}-error` : noteHintId}
              className="min-h-[96px] w-full rounded-[6px] border border-field bg-paper px-3.5 py-2.5 text-base text-ink"
            />
            {noteError ? (
              <p id={`${noteId}-error`} className="text-[0.9rem] font-medium text-finish">
                {noteError}
              </p>
            ) : null}
          </div>

          <div>
            <SubmitButton
              label={preview.isResuming ? t('resumeButton') : t('submitButton')}
              pendingLabel={tShared('working')}
              variant="danger"
            />
          </div>
        </form>
      )}
    </div>
  );
}
