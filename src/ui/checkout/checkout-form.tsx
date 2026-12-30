'use client';

import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_CHECKOUT_STATE } from '@/app/[locale]/checkout/[code]/action-types';
import { submitCheckoutAction } from '@/app/[locale]/checkout/[code]/actions';
import type { CheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { Gateway } from '@/modules/payments';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit } from '@/ui/submit-button';
import { CheckoutSummary } from './checkout-summary';
import { SectionBilling } from './section-billing';
import { SectionReviewPay } from './section-review-pay';
import { SectionSeatsAddOns } from './section-seats-addons';
import { useCheckoutHoldSync } from './use-checkout-hold-sync';

export interface CheckoutFormProps {
  data: CheckoutPageData;
  locale: Locale;
}

function ClosedOrderLinks({
  raceDaySlug,
  orderCode,
  isResale,
}: {
  raceDaySlug: string;
  orderCode: string;
  isResale: boolean;
}) {
  const t = useTranslations('checkout');
  const tResale = useTranslations('resale.market.checkout');
  return (
    <div className="flex flex-wrap gap-3">
      <Link
        href={isResale ? '/resale' : `/race-days/${raceDaySlug}`}
        className={buttonClasses('primary')}
      >
        {isResale ? tResale('backToResale') : t('backToRaceDay')}
      </Link>
      <Link href={`/orders/${orderCode}`} className={buttonClasses('quiet')}>
        {t('backToOrder')}
      </Link>
    </div>
  );
}

export function CheckoutForm({ data, locale }: CheckoutFormProps) {
  const t = useTranslations('checkout');
  const [state, formAction, isPending] = useActionState(
    submitCheckoutAction,
    INITIAL_CHECKOUT_STATE,
  );
  const [holdExpired, setHoldExpired] = useState(
    () => data.order.expiresAt.getTime() <= Date.parse(data.nowIso),
  );
  const summaryRef = useRef<HTMLDivElement | null>(null);
  useCheckoutHoldSync(data.order.code, data.order.expiresAt.toISOString(), data.nowIso);

  const defaultGateway: Gateway = data.gateways.includes('simulator')
    ? 'simulator'
    : (data.gateways[0] ?? 'simulator');

  const initialAddOns = useMemo(() => {
    const map: Record<string, number> = {};
    for (const opt of data.addOnOptions) {
      map[String(opt.raceDayAddOnId)] = opt.selectedQuantity;
    }
    return map;
  }, [data.addOnOptions]);

  const [gateway, setGateway] = useState<Gateway>(
    state.values?.gateway ?? defaultGateway,
  );
  const [addOnQty, setAddOnQty] = useState<Record<string, number>>(
    state.values?.addOns ?? initialAddOns,
  );
  const [companyName, setCompanyName] = useState(
    state.values?.companyName ?? data.order.billing?.companyName ?? '',
  );
  const [address, setAddress] = useState(
    state.values?.address ?? data.order.billing?.address ?? '',
  );
  const [taxId, setTaxId] = useState(
    state.values?.taxId ?? data.order.billing?.taxId ?? '',
  );

  useEffect(() => {
    if (state.status === 'error' && state.message) {
      summaryRef.current?.focus();
    }
  }, [state]);

  const seatsSubtotalMinor = data.order.items.reduce(
    (sum, item) => sum + item.priceMinor,
    0,
  );

  const addOnsCount = data.addOnOptions.reduce(
    (sum, opt) => sum + (addOnQty[String(opt.raceDayAddOnId)] ?? 0),
    0,
  );
  const addOnsSubtotalMinor = data.addOnOptions.reduce(
    (sum, opt) => sum + (addOnQty[String(opt.raceDayAddOnId)] ?? 0) * opt.priceMinor,
    0,
  );
  const totalMinor = seatsSubtotalMinor + addOnsSubtotalMinor;

  const billingHasContent = Boolean(
    companyName.trim() || address.trim() || taxId.trim(),
  );
  const hasBillingError = Boolean(
    state.fieldErrors['billing-company'] ||
      state.fieldErrors['billing-address'] ||
      state.fieldErrors['billing-tax-id'],
  );

  const errorItems =
    state.status === 'error' && state.message
      ? Object.keys(state.fieldErrors).length > 0
        ? Object.entries(state.fieldErrors).map(([fieldId, message]) => ({
            fieldId,
            message,
          }))
        : [{ message: state.message }]
      : [];

  return (
    <div className="mt-8 grid grid-cols-1 gap-10 min-[960px]:grid-cols-[minmax(0,1fr)_360px] min-[960px]:items-start">
      <div className="min-w-0">
        {data.hasDeclinedAttempt ? (
          <div
            role="alert"
            className="mb-6 rounded-[6px] border-2 border-finish bg-surface p-4 text-ink"
          >
            <p className="font-semibold text-finish">{t('declinedNoticeTitle')}</p>
            <p className="mt-1 text-base text-ink">{t('declinedNoticeBody')}</p>
          </div>
        ) : null}

        <div className={errorItems.length > 0 ? 'mb-6 space-y-3' : undefined}>
          <FormErrorSummary
            title={t('errorSummaryTitle')}
            errors={errorItems}
            summaryRef={summaryRef}
          />
          {errorItems.length > 0 && (state.errorCode === 'EXPIRED' || state.errorCode === 'NOT_FOUND') ? (
            <ClosedOrderLinks
              raceDaySlug={data.order.raceDay.slug}
              orderCode={data.order.code}
              isResale={data.order.resaleListingId != null}
            />
          ) : null}
        </div>

        <form action={formAction} onSubmit={guardFormSubmit(isPending)} noValidate className="space-y-10">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="orderCode" value={data.order.code} />

          <SectionSeatsAddOns
            data={data}
            locale={locale}
            addOnQty={addOnQty}
            onChangeQty={(id, qty) =>
              setAddOnQty((prev) => ({ ...prev, [String(id)]: qty }))
            }
          />

          <SectionBilling
            companyName={companyName}
            address={address}
            taxId={taxId}
            onCompanyNameChange={setCompanyName}
            onAddressChange={setAddress}
            onTaxIdChange={setTaxId}
            fieldErrors={state.fieldErrors}
            defaultOpen={billingHasContent || hasBillingError}
          />

          <SectionReviewPay
            gateways={data.gateways}
            selectedGateway={gateway}
            onGatewayChange={setGateway}
            orderCode={data.order.code}
            totalMinor={totalMinor}
            currency={data.order.currency}
            locale={locale}
            isPending={isPending}
            holdExpired={holdExpired}
            raceDaySlug={data.order.raceDay.slug}
            isResale={data.order.resaleListingId != null}
          />
        </form>
      </div>

      <CheckoutSummary
        data={data}
        locale={locale}
        seatsSubtotalMinor={seatsSubtotalMinor}
        addOnsCount={addOnsCount}
        addOnsSubtotalMinor={addOnsSubtotalMinor}
        totalMinor={totalMinor}
        onExpiredChange={setHoldExpired}
      />
    </div>
  );
}
