'use client';

import { useTranslations } from 'next-intl';

export function CheckoutResaleHeader({ isResale }: { isResale: boolean }) {
  const tBadge = useTranslations('resale.badge');
  const tCheckout = useTranslations('resale.market.checkout');
  if (!isResale) return null;

  return (
    <p className="mb-3 flex flex-wrap items-center gap-2 text-base font-medium text-ink">
      <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-ink bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold text-ink">
        {tBadge('orderTag')}
      </span>
      <span className="text-muted">{tCheckout('headingNote')}</span>
    </p>
  );
}

export function CheckoutResalePolicyNote({ isResale }: { isResale: boolean }) {
  const tCheckout = useTranslations('resale.market.checkout');
  if (!isResale) return null;
  return <p className="mt-2 text-base font-medium text-ink">{tCheckout('refundNote')}</p>;
}
