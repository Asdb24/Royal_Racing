'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import {
  INITIAL_SELL_TICKET_STATE,
  sellPriceInputId,
  type SellTicketFormState,
} from '@/app/[locale]/tickets/resale-action-types';
import { sellTicketFormAction } from '@/app/[locale]/tickets/resale-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { buttonClasses } from '@/ui/button';
import { SubmitButton } from '@/ui/submit-button';
import { Field, fieldDescribedBy, inputClasses } from '@/ui/field';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { formatResalePriceInput, type ResaleCurrency } from './seller-price-parse';

export interface SellerSellFormProps {
  ticketCode: string;
  currency: ResaleCurrency;
  originalPriceMinor: number;
  closeTimeLabel: string;
  salesCloseMinutes: number;
  locale: Locale;
  viewerIsDemo: boolean;
  initialState?: SellTicketFormState;
}

export function SellerSellForm({
  ticketCode,
  currency,
  originalPriceMinor,
  closeTimeLabel,
  salesCloseMinutes,
  locale,
  viewerIsDemo,
  initialState = INITIAL_SELL_TICKET_STATE,
}: SellerSellFormProps) {
  const t = useTranslations('resale.sell');
  const [state, formAction, isPending] = useActionState(sellTicketFormAction, initialState);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastAttemptRef = useRef(0);

  useEffect(() => {
    if (state.status === 'error' && state.attemptId !== lastAttemptRef.current) {
      lastAttemptRef.current = state.attemptId;
      summaryRef.current?.focus();
    }
  }, [state]);

  const priceId = sellPriceInputId(ticketCode);
  const priceError = state.fieldErrors[priceId];
  const fieldLabel = t(currency === 'JPY' ? 'priceFieldLabelJpy' : 'priceFieldLabelUsd');
  const maxFormatted = formatMoney(originalPriceMinor, currency, locale);
  const priceHint = t(currency === 'JPY' ? 'priceHintJpy' : 'priceHintUsd', { maxPrice: maxFormatted });
  const defaultValue = state.values.askPrice ?? formatResalePriceInput(originalPriceMinor, currency);

  return (
    <div className="space-y-6">
      <FormErrorSummary
        title={t('errorSummaryTitle')}
        errors={state.errors}
        summaryRef={summaryRef}
        fieldLabels={{ [priceId]: fieldLabel }}
      />

      <form key={state.attemptId} action={formAction} noValidate className="space-y-6">
        <KeepEarlyInput />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="ticketCode" value={ticketCode} />

        <p className="text-base text-muted">{t('requiredHint')}</p>

        <Field id={priceId} label={fieldLabel} hint={priceHint} error={priceError} required>
          <input
            id={priceId}
            name="askPrice"
            type="text"
            inputMode={currency === 'JPY' ? 'numeric' : 'decimal'}
            autoComplete="off"
            spellCheck={false}
            required
            defaultValue={defaultValue}
            aria-invalid={priceError ? true : undefined}
            aria-describedby={fieldDescribedBy(priceId, {
              hasHint: true,
              hasError: Boolean(priceError),
            })}
            className={`${inputClasses(Boolean(priceError))} tabular-nums`}
          />
        </Field>

        <section
          aria-labelledby={`resale-rules-heading-${ticketCode}`}
          className="space-y-3 rounded-[6px] border border-rule bg-paper p-5"
        >
          <h2 id={`resale-rules-heading-${ticketCode}`} className="text-[1.15rem] font-semibold text-ink">
            {t('rulesHeading')}
          </h2>
          <ul className="list-disc space-y-2 pl-5 text-base leading-relaxed text-ink">
            <li>{t('rulePayout')}</li>
            <li>{t('ruleClose', { minutes: salesCloseMinutes, closeTime: closeTimeLabel })}</li>
            <li>{t('ruleCode')}</li>
            <li>{t('ruleCancelledDay')}</li>
          </ul>
        </section>

        {viewerIsDemo ? (
          <p className="rounded-[6px] border-l-4 border-field bg-mist px-4 py-3 text-base text-ink">
            {t('demoNote')}
          </p>
        ) : null}

        <div className="flex flex-col gap-3 pt-1 min-[640px]:flex-row min-[640px]:flex-wrap">
          <SubmitButton pending={isPending} pendingLabel={t('submitting')}>
            {t('submitCta')}
          </SubmitButton>
          <Link href="/tickets" className={buttonClasses('quiet')}>
            {t('keepTicket')}
          </Link>
        </div>
      </form>
    </div>
  );
}
