import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { standDisplayName } from '@/lib/stand-names';
import { ProperName } from '@/ui/proper-name';
import type { AccountResaleListingItem } from './seller-account-data';

export function SellerAccountGroup({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-[1.15rem] font-semibold text-ink">{heading}</h3>
      <ul className="list-none divide-y divide-rule border-y border-rule p-0">{children}</ul>
    </div>
  );
}

export function SellerAccountRow({
  item,
  locale,
  generalAdmission,
  statusLine,
  action,
}: {
  item: AccountResaleListingItem;
  locale: Locale;
  generalAdmission: string;
  statusLine: string;
  action?: ReactNode;
}) {
  const stand = standDisplayName(item.standCode, item.venueDirection)[locale];
  return (
    <li className="flex flex-col gap-3 py-4 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="text-base font-semibold text-ink">
          <ProperName nameEn={item.raceNameEn} nameJa={item.raceNameJa} locale={locale} />
        </p>
        <p className="text-base text-muted">
          <time dateTime={item.onDate}>{formatRaceDate(item.onDate, locale)}</time>
          {` · ${stand}, ${item.seatLabel ?? generalAdmission}`}
        </p>
        <p className="text-base text-ink tabular-nums">{statusLine}</p>
      </div>
      {action}
    </li>
  );
}
