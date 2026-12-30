import { useTranslations } from 'next-intl';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';

export function OrderResaleSummaryRow({
  order,
  locale,
}: {
  order: OrderPageData['order'];
  locale: Locale;
}) {
  const tOrder = useTranslations('resale.market.order');
  if (order.resaleListingId == null) return null;
  const paidText = formatMoney(order.totalMinor, order.currency, locale);

  return (
    <div className="mt-4 space-y-1.5 border-t border-rule pt-4">
      <p className="text-base font-semibold text-ink">{tOrder('summaryLabel')}</p>
      <p className="text-base text-muted">{tOrder('summaryNote')}</p>
      <p className="text-base text-ink">{tOrder('refundRuleNote', { price: paidText })}</p>
    </div>
  );
}
