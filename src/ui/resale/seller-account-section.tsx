import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { dateInZone, formatShortDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { buttonClasses } from '@/ui/button';
import { formatTransferDateTime } from '@/ui/transfer/format-transfer-time';
import { loadAccountResaleListings, type AccountResaleListingItem } from './seller-account-data';
import { SellerAccountGroup, SellerAccountRow } from './seller-account-row';

type EndedStatus = 'withdrawn' | 'expired' | 'cancelled_by_system';

export interface SellerAccountLabels {
  heading: string;
  intro: string;
  onSaleHeading: string;
  soldHeading: string;
  endedHeading: string;
  manageOnTickets: string;
  viewOrderRefund: string;
  generalAdmission: string;
  listedForLine: (price: string) => string;
  heldUntilLine: (price: string, time: string) => string;
  soldForLine: (price: string, date: string) => string;
  endedLine: (status: EndedStatus, price: string, date: string) => string;
}

const isEnded = (status: AccountResaleListingItem['status']): status is EndedStatus =>
  status === 'withdrawn' || status === 'expired' || status === 'cancelled_by_system';

function statusLine(item: AccountResaleListingItem, locale: Locale, labels: SellerAccountLabels): string {
  const price = formatMoney(item.askPriceMinor, item.currency, locale);
  const closedOn = formatShortDate(
    dateInZone(item.soldAt ?? item.resolvedAt ?? item.listedAt, item.venueTimezone),
    locale,
  );
  if (item.status === 'sold') return labels.soldForLine(price, closedOn);
  if (isEnded(item.status)) return labels.endedLine(item.status, price, closedOn);
  return item.status === 'held' && item.holdExpiresAt
    ? labels.heldUntilLine(price, formatTransferDateTime(item.holdExpiresAt, item.venueTimezone, locale))
    : labels.listedForLine(price);
}

function RowAction({ item, labels }: { item: AccountResaleListingItem; labels: SellerAccountLabels }) {
  const className = `${buttonClasses('quiet')} shrink-0`;
  if (item.status === 'listed' || item.status === 'held') {
    return (
      <Link href="/tickets" className={className}>
        {labels.manageOnTickets}
        <span className="sr-only"> {item.ticketCode}</span>
      </Link>
    );
  }
  if (item.status !== 'sold' || !item.sellerOrderCode) return null;
  return (
    <Link href={`/orders/${encodeURIComponent(item.sellerOrderCode)}`} className={className}>
      {labels.viewOrderRefund}
      <span className="sr-only"> {item.sellerOrderCode}</span>
    </Link>
  );
}

export function SellerAccountResaleView({
  items,
  locale,
  labels,
}: {
  items: readonly AccountResaleListingItem[];
  locale: Locale;
  labels: SellerAccountLabels;
}) {
  if (items.length === 0) return null;
  const groups = [
    { heading: labels.onSaleHeading, rows: items.filter((item) => item.status === 'listed' || item.status === 'held') },
    { heading: labels.soldHeading, rows: items.filter((item) => item.status === 'sold') },
    { heading: labels.endedHeading, rows: items.filter((item) => isEnded(item.status)) },
  ];

  return (
    <section aria-labelledby="account-resale-heading" className="space-y-6 border-t border-rule pt-8">
      <div className="min-w-0 space-y-1">
        <h2 id="account-resale-heading" className="text-[1.4rem] font-semibold text-ink">
          {labels.heading}
        </h2>
        <p className="text-base text-muted">{labels.intro}</p>
      </div>
      {groups.map(({ heading, rows }) =>
        rows.length > 0 ? (
          <SellerAccountGroup key={heading} heading={heading}>
            {rows.map((item) => (
              <SellerAccountRow
                key={item.id}
                item={item}
                locale={locale}
                generalAdmission={labels.generalAdmission}
                statusLine={statusLine(item, locale, labels)}
                action={<RowAction item={item} labels={labels} />}
              />
            ))}
          </SellerAccountGroup>
        ) : null,
      )}
    </section>
  );
}

export async function SellerAccountResaleSection({
  userId,
  locale,
}: {
  userId: string;
  locale: Locale;
}) {
  const items = await loadAccountResaleListings(db(), userId);
  if (items.length === 0) return null;
  const [t, tTickets] = await Promise.all([
    getTranslations({ locale, namespace: 'resale.sell' }),
    getTranslations({ locale, namespace: 'tickets' }),
  ]);

  return (
    <SellerAccountResaleView
      items={items}
      locale={locale}
      labels={{
        heading: t('account.heading'),
        intro: t('account.intro'),
        onSaleHeading: t('account.onSaleHeading'),
        soldHeading: t('account.soldHeading'),
        endedHeading: t('account.endedHeading'),
        manageOnTickets: t('account.manageOnTickets'),
        viewOrderRefund: t('account.viewOrderRefund'),
        generalAdmission: tTickets('generalAdmission'),
        listedForLine: (price) => t('account.listedForLine', { price }),
        heldUntilLine: (price, time) => t('account.heldUntilLine', { price, time }),
        soldForLine: (price, date) => t('account.soldForLine', { price, date }),
        endedLine: (status, price, date) => t(`account.endedLine.${status}`, { price, date }),
      }}
    />
  );
}
