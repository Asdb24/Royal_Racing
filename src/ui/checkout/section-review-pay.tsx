'use client';

import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { Currency, Gateway } from '@/modules/payments';
import { Button } from '@/ui/button';

export interface SectionReviewPayProps {
  gateways: readonly Gateway[];
  selectedGateway: Gateway;
  onGatewayChange: (gateway: Gateway) => void;
  orderCode: string;
  totalMinor: number;
  currency: Currency;
  locale: Locale;
  isPending: boolean;
}

export function SectionReviewPay({
  gateways,
  selectedGateway,
  onGatewayChange,
  orderCode,
  totalMinor,
  currency,
  locale,
  isPending,
}: SectionReviewPayProps) {
  const t = useTranslations('checkout');
  const totalText = formatMoney(totalMinor, currency, locale);

  return (
    <section
      aria-labelledby="checkout-step-3"
      className="border-t border-rule pt-6"
    >
      <h2 id="checkout-step-3" className="text-[1.45rem] font-semibold text-ink">
        {t('step3Heading')}
      </h2>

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
        <Button
          type="submit"
          data-testid="checkout-pay-button"
          disabled={isPending}
          className="w-full text-[1.05rem] min-[640px]:w-auto min-[640px]:min-w-[240px]"
        >
          {isPending
            ? t('submitPending')
            : t('submitButton', { total: totalText })}
        </Button>
      </div>
    </section>
  );
}
