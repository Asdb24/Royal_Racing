'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import {
  cancelPackageOrderAction,
  type CancelPackageActionState,
} from '@/app/[locale]/tickets/cancel-package-action';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatShortDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { standNameKey } from '@/lib/stand-names';
import type { OrderView } from '@/modules/payments';
import type { CancelPackageError, PackageCancelQuote } from '@/modules/tickets';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';

const INITIAL_CANCEL_PKG_STATE: CancelPackageActionState = {
  status: 'idle',
  orderCode: null,
  errorCode: null,
  refundMinor: null,
  updatedRefundMinor: null,
};

export interface CancelBundleViewProps {
  order: OrderView;
  raceNamesByDay: Record<number, { en: string; ja: string | null }>;
  quote: PackageCancelQuote | null;
  quoteError: CancelPackageError | null;
  locale: Locale;
}

function CancelBundleDetails({
  order,
  raceNamesByDay,
  locale,
}: {
  order: OrderView;
  raceNamesByDay: Record<number, { en: string; ja: string | null }>;
  locale: Locale;
}) {
  const t = useTranslations('packages.cancelPage');
  const tCourse = useTranslations('common.course');
  const activeItems = order.items.filter((i) => i.ticketStatus === 'valid');
  const activeAddOns = order.addOns.filter((a) => a.cancelledAt === null);
  const venueTitle =
    locale === 'ja' ? (order.raceDay.venueNameJa ?? order.raceDay.venueNameEn) : order.raceDay.venueNameEn;

  return (
    <>
      <div className="space-y-3 border-t border-rule pt-5">
        <h2 className="text-[1.2rem] font-semibold text-ink">{t('includedTicketsHeading')}</h2>
        <ul className="list-none divide-y divide-rule border-t border-rule p-0">
          {activeItems.map((item) => {
            const race = raceNamesByDay[item.raceDayId];
            const raceTitle = race ? (locale === 'ja' ? (race.ja ?? race.en) : race.en) : venueTitle;
            const standName = tCourse(standNameKey(item.standCode, order.raceDay.venueDirection));
            return (
              <li key={item.orderItemId} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-base">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{raceTitle}</p>
                  <p className="text-muted">
                    {formatRaceDate(item.onDate, locale)} · {venueTitle} · {standName} {item.row}{item.number}
                  </p>
                </div>
                <span className="font-semibold tabular-nums text-ink">
                  {formatMoney(item.priceMinor, order.currency, locale)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {activeAddOns.length > 0 ? (
        <div className="space-y-3 border-t border-rule pt-5">
          <h2 className="text-[1.2rem] font-semibold text-ink">{t('includedAddOnsHeading')}</h2>
          <ul className="list-none divide-y divide-rule border-t border-rule p-0">
            {activeAddOns.map((ao) => {
              const name = locale === 'ja' ? ao.nameJa : locale === 'vi' ? ao.nameVi : ao.nameEn;
              return (
                <li key={ao.raceDayAddOnId} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-base">
                  <span className="text-ink">
                    {name} × {ao.quantity} ({formatShortDate(ao.onDate, locale)})
                  </span>
                  <span className="font-semibold tabular-nums text-ink">
                    {formatMoney(ao.totalMinor, order.currency, locale)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </>
  );
}

export function CancelBundleView({
  order,
  raceNamesByDay,
  quote,
  quoteError,
  locale,
}: CancelBundleViewProps) {
  const t = useTranslations('packages.cancelPage');
  const [state, formAction, isPending] = useActionState(
    cancelPackageOrderAction,
    INITIAL_CANCEL_PKG_STATE,
  );
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const amountAlertRef = useRef<HTMLDivElement | null>(null);
  const doneHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const amountChanged = state.status === 'amount_changed' && state.updatedRefundMinor !== null;
  const activeRefundMinor = amountChanged ? state.updatedRefundMinor! : quote?.refundMinor ?? null;
  const activeBps =
    amountChanged && state.updatedBps != null ? state.updatedBps : quote?.bps ?? null;

  useEffect(() => {
    if (state.status === 'error') summaryRef.current?.focus();
    else if (state.status === 'amount_changed') amountAlertRef.current?.focus();
    else if (state.status === 'success') doneHeadingRef.current?.focus();
  }, [state]);

  if (state.status === 'success') {
    const refunded = formatMoney(state.refundMinor ?? 0, order.currency, locale);
    return (
      <section className="mx-auto max-w-[680px] space-y-6 rounded-[8px] border border-ink bg-surface p-6 min-[640px]:p-8">
        <h1 ref={doneHeadingRef} tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.25rem)] font-semibold text-ink">
          {t('successHeading')}
        </h1>
        <FormStatusBanner message={t('successBody', { code: order.code, amount: refunded })} />
        <div className="flex flex-wrap gap-3">
          <Link href="/tickets" className={buttonClasses('primary')}>
            {t('backToTickets')}
          </Link>
          <Link href={`/orders/${encodeURIComponent(order.code)}`} className={buttonClasses('quiet')}>
            {t('viewOrderLink', { code: order.code })}
          </Link>
        </div>
      </section>
    );
  }

  const rawError = state.status === 'error' ? state.errorCode : quoteError;
  const effectiveError = rawError && rawError !== 'AMOUNT_CHANGED' ? rawError : null;
  const errors = effectiveError ? [{ message: t(`errors.${effectiveError}`) }] : [];

  return (
    <section className="mx-auto max-w-[680px] space-y-6 bg-surface p-6 min-[640px]:p-8">
      <header className="space-y-2">
        <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.25rem)] font-semibold text-ink">
          {t('heading', { code: order.code })}
        </h1>
        <p className="text-base text-muted">{t('intro')}</p>
        <p className="border-l-4 border-finish bg-mist px-4 py-3 text-base font-medium text-ink">
          {t('wholeBundleWarning')}
        </p>
      </header>

      <FormErrorSummary
        title={t('errorSummaryTitle')}
        errors={errors}
        summaryRef={summaryRef}
      />

      {amountChanged && activeBps !== null ? (
        <div
          ref={amountAlertRef}
          tabIndex={-1}
          role="alert"
          className="border-l-4 border-finish bg-mist p-4 text-base text-ink focus-visible:outline-[3px] focus-visible:outline-ink"
        >
          <p className="font-semibold text-finish">{t('amountChangedTitle')}</p>
          <p className="mt-1">
            {t('amountChangedBody', {
              amount: formatMoney(activeRefundMinor!, order.currency, locale),
              percent: Math.round(activeBps / 100),
            })}
          </p>
        </div>
      ) : null}

      <CancelBundleDetails order={order} raceNamesByDay={raceNamesByDay} locale={locale} />

      {quote && activeRefundMinor !== null && activeBps !== null && !quoteError ? (
        <div className="space-y-4 pt-1">
          <div className="border-y-2 border-ink bg-paper px-4 py-5">
            <p className="text-base text-muted">{t('refundAmountLabel')}</p>
            <p className="mt-1 text-[1.9rem] font-semibold tabular-nums text-ink">
              {formatMoney(activeRefundMinor, order.currency, locale)}
            </p>
            <p className="mt-2 text-base text-ink">
              {t('basisDayReason', {
                percent: Math.round(activeBps / 100),
                date: formatRaceDate(quote.basisOnDate, locale),
              })}
            </p>
          </div>
          <form
            action={formAction}
            onSubmit={guardFormSubmit(isPending)}
            className="flex flex-wrap gap-3"
          >
            <KeepEarlyInput />
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="orderCode" value={order.code} />
            <input type="hidden" name="expectedAmountMinor" value={String(activeRefundMinor)} />
            <SubmitButton pending={isPending}>
              {amountChanged
                ? t('confirmChangedButton', { amount: formatMoney(activeRefundMinor, order.currency, locale) })
                : t('confirmButton', { amount: formatMoney(activeRefundMinor, order.currency, locale) })}
            </SubmitButton>
            <Link href="/tickets" className={buttonClasses('quiet')}>
              {t('keepBundleLink')}
            </Link>
          </form>
        </div>
      ) : (
        <div className="pt-2">
          <Link href="/tickets" className={buttonClasses('quiet')}>
            {t('backToTickets')}
          </Link>
        </div>
      )}
    </section>
  );
}
