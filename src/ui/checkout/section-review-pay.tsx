'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { Currency, Gateway } from '@/modules/payments';
import { buttonClasses } from '@/ui/button';
import { SubmitButton } from '@/ui/submit-button';

export interface SectionReviewPayProps {
  gateways: readonly Gateway[];
  selectedGateway: Gateway;
  onGatewayChange: (gateway: Gateway) => void;
  orderCode: string;
  totalMinor: number;
  currency: Currency;
  locale: Locale;
  isPending: boolean;
  holdExpired: boolean;
  raceDaySlug: string;
  isResale?: boolean;
}

/** Takes the place of the payment choices once the seats are no longer held. */
function HoldEnded({ raceDaySlug, isResale }: { raceDaySlug: string; isResale: boolean }) {
  const t = useTranslations('checkout');
  const tResale = useTranslations('resale.market.checkout');
  return (
    <>
      <p className="font-semibold text-finish">{t('holdExpired')}</p>
      <p className="mt-1 text-base">{isResale ? tResale('holdEndedBody') : t('holdEndedBody')}</p>
      <Link
        href={isResale ? '/resale' : `/race-days/${raceDaySlug}`}
        className={`${buttonClasses('primary')} mt-4`}
      >
        {isResale ? tResale('backToResale') : t('chooseSeatsAgain')}
      </Link>
    </>
  );
}

type PaymentChoicesProps = Omit<SectionReviewPayProps, 'holdExpired' | 'raceDaySlug' | 'isResale'>;

function PaymentChoices({
  gateways,
  selectedGateway,
  onGatewayChange,
  orderCode,
  totalMinor,
  currency,
  locale,
  isPending,
}: PaymentChoicesProps) {
  const t = useTranslations('checkout');
  const totalText = formatMoney(totalMinor, currency, locale);

  return (
    <>
      <fieldset className="mt-4 space-y-3">
        <legend className="mb-2 text-base font-medium text-ink">
          {t('gatewayLegend')}
        </legend>

        {gateways.map((gw) => {
          const isChecked = selectedGateway === gw;
          const label =
            gw === 'simulator' ? t('gatewaySimulator') : t('gatewayStripe');
          const desc =
            gw === 'simulator'
              ? t('gatewaySimulatorDesc')
              : t('gatewayStripeDesc');
          return (
            <label
              key={gw}
              className={`flex min-h-[56px] cursor-pointer items-start gap-3 rounded-[6px] border p-4 ${
                isChecked
                  ? 'border-2 border-ink bg-mist'
                  : 'border-field bg-surface'
              }`}
            >
              <input
                type="radio"
                name="gateway"
                value={gw}
                checked={isChecked}
                onChange={() => onGatewayChange(gw)}
                className="mt-1 h-5 w-5 shrink-0 accent-ink"
              />
              <span className="min-w-0">
                <span className="block text-base font-semibold text-ink">
                  {label}
                </span>
                <span className="mt-0.5 block text-sm text-muted">{desc}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="mt-5 rounded-[6px] border border-rule bg-surface px-4 py-3 text-base text-ink">
        <p className="font-medium">
          {t('orderCodeLabel')}:{' '}
          <span className="font-mono tabular-nums">{orderCode}</span>
        </p>
        <p className="mt-1 text-[max(16px,0.9rem)] text-muted">{t('demoBannerBody')}</p>
      </div>

      <div className="mt-6">
        <SubmitButton
          data-testid="checkout-pay-button"
          pending={isPending}
          pendingLabel={t('submitPending')}
          className="w-full text-[1.05rem] min-[640px]:w-auto min-[640px]:min-w-[240px]"
        >
          {t('submitButton', { total: totalText })}
        </SubmitButton>
      </div>
    </>
  );
}

export function SectionReviewPay({ holdExpired, raceDaySlug, isResale = false, ...choices }: SectionReviewPayProps) {
  const t = useTranslations('checkout');
  // A page that opens on an ended hold has nothing new to announce.
  const [endedBefore] = useState(holdExpired);

  return (
    <section
      aria-labelledby="checkout-step-3"
      className="border-t border-rule pt-6"
    >
      <h2 id="checkout-step-3" className="text-[1.45rem] font-semibold text-ink">
        {t('step3Heading')}
      </h2>
      <div
        role={endedBefore ? undefined : 'alert'}
        className={holdExpired ? 'mt-4 rounded-[6px] border-2 border-finish bg-surface p-4 text-ink' : 'sr-only'}
      >
        {holdExpired ? <HoldEnded raceDaySlug={raceDaySlug} isResale={isResale} /> : null}
      </div>
      {holdExpired ? null : <PaymentChoices {...choices} />}
    </section>
  );
}
