'use client';

import { useTranslations } from 'next-intl';
import type { CheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { CheckoutBundlePolicyNote } from '@/ui/packages/checkout-bundle-helpers';
import { CheckoutResalePolicyNote } from '@/ui/resale/market-checkout-helpers';
import { HoldCountdown } from './hold-countdown';

function includedTaxMinor(totalMinor: number, rateBps: number): number {
  return Number((BigInt(totalMinor) * BigInt(rateBps)) / (10_000n + BigInt(rateBps)));
}

export interface CheckoutSummaryProps {
  data: CheckoutPageData;
  locale: Locale;
  seatsSubtotalMinor: number;
  addOnsCount: number;
  addOnsSubtotalMinor: number;
  totalMinor: number;
  onExpiredChange: (expired: boolean) => void;
}

function formatWindow(
  hours: number,
  t: ReturnType<typeof useTranslations<'checkout'>>,
): string {
  if (hours >= 72 && hours % 24 === 0) {
    return t('refundPolicyDays', { days: hours / 24 });
  }
  return t('refundPolicyHours', { hours });
}

function formatTaxPercent(rateBps: number): string {
  const whole = Math.floor(rateBps / 100);
  const frac = rateBps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0+$/, '')}`;
}

export function CheckoutSummary({
  data,
  locale,
  seatsSubtotalMinor,
  addOnsCount,
  addOnsSubtotalMinor,
  totalMinor,
  onExpiredChange,
}: CheckoutSummaryProps) {
  const t = useTranslations('checkout');
  const isResale = data.order.resaleListingId != null;
  const taxMinor = includedTaxMinor(totalMinor, data.order.taxRateBps);
  const policy = data.refundPolicy;
  const fullLabel = formatWindow(policy.fullBeforeHours, t);
  const partialLabel = formatWindow(policy.partialBeforeHours, t);
  const partialPct = Math.round(policy.partialBps / 100);

  return (
    <aside
      aria-labelledby="checkout-summary-heading"
      className="space-y-4 min-[960px]:sticky min-[960px]:top-24 print:static"
    >
      <HoldCountdown
        orderId={data.order.id}
        orderCode={data.order.code}
        locale={locale}
        expiresAtIso={data.order.expiresAt.toISOString()}
        renderedAtIso={data.nowIso}
        extensionsUsed={data.order.extensions}
        maxExtensions={data.maxExtensions}
        holdMinutes={data.holdMinutes}
        timezone={data.order.raceDay.venueTimezone}
        isResale={isResale}
        onExpiredChange={onExpiredChange}
      />

      <div className="rounded-[6px] border border-rule bg-surface p-5">
        <h2
          id="checkout-summary-heading"
          className="text-[1.2rem] font-semibold text-ink"
        >
          {t('summaryHeading')}
        </h2>

        <dl className="mt-4 space-y-2.5 text-base">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted">
              {t('seatsSubtotal', { count: data.order.items.length })}
            </dt>
            <dd className="font-medium tabular-nums text-ink">
              {formatMoney(seatsSubtotalMinor, data.order.currency, locale)}
            </dd>
          </div>
          {addOnsCount > 0 ? (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted">
                {t('addOnsSubtotal', { count: addOnsCount })}
              </dt>
              <dd className="font-medium tabular-nums text-ink">
                {formatMoney(addOnsSubtotalMinor, data.order.currency, locale)}
              </dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-3 border-t border-ink pt-3 text-[1.2rem] font-semibold">
            <dt className="text-ink">{t('totalLabel')}</dt>
            <dd className="tabular-nums text-ink">
              {formatMoney(totalMinor, data.order.currency, locale)}
            </dd>
          </div>
        </dl>

        <p className="mt-2 text-sm text-muted">
          {t('taxIncludedNote', {
            tax: formatMoney(taxMinor, data.order.currency, locale),
            rate: formatTaxPercent(data.order.taxRateBps),
          })}
        </p>

        <div className="mt-5 border-t border-rule pt-4">
          <h3 className="text-base font-semibold text-ink">
            {t('refundPolicyHeading')}
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            <li>{t('refundPolicyFull', { hours: fullLabel })}</li>
            <li>
              {t('refundPolicyPartial', {
                from: fullLabel,
                to: partialLabel,
                percent: partialPct,
              })}
            </li>
            <li>{t('refundPolicyNone', { hours: partialLabel })}</li>
          </ul>
          {isResale ? (
            <CheckoutResalePolicyNote isResale />
          ) : (
            <p className="mt-2 text-sm text-muted">{t('policyNote')}</p>
          )}
          <CheckoutBundlePolicyNote isBundle={data.order.packageId != null} />
        </div>
      </div>
    </aside>
  );
}
