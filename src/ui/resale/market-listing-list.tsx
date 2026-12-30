import type { Locale } from '@/i18n/routing';
import type { TrackDirection } from '@/lib/stand-names';
import type { PublicResaleListing } from '@/modules/resale';
import { Reveal } from '@/ui/motion';
import { MarketListingRow } from './market-listing-row';

export interface MarketListingListProps {
  items: readonly PublicResaleListing[];
  directionsByRaceDay: Readonly<Record<number, TrackDirection>>;
  locale: Locale;
}

export function MarketListingList({
  items,
  directionsByRaceDay,
  locale,
}: MarketListingListProps) {
  return (
    <Reveal as="div" variant="rise" className="mt-4">
      <ul className="list-none divide-y divide-rule border-y border-rule p-0">
        {items.map((listing) => (
          <MarketListingRow
            key={listing.id}
            listing={listing}
            direction={directionsByRaceDay[listing.raceDayId] ?? 'left'}
            locale={locale}
          />
        ))}
      </ul>
    </Reveal>
  );
}
