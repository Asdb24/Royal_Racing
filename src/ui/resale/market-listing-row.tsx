import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { standNameKey, type TrackDirection } from '@/lib/stand-names';
import type { PublicResaleListing } from '@/modules/resale';
import { buttonClasses } from '@/ui/button';
import { ProperName } from '@/ui/proper-name';
import { formatLocalAndViewerTime } from './market-format';

export interface MarketListingRowProps {
  listing: PublicResaleListing;
  direction: TrackDirection;
  locale: Locale;
}

export function MarketListingRow({
  listing,
  direction,
  locale,
}: MarketListingRowProps) {
  const tCard = useTranslations('resale.market.card');
  const tCourse = useTranslations('common.course');
  const standLabel = tCourse(standNameKey(listing.standCode, direction));
  const seatText = listing.seatLabel
    ? tCard('seatLabel', { seat: listing.seatLabel })
    : tCard('generalAdmission');
  const askText = formatMoney(listing.askPriceMinor, listing.currency, locale);
  const originalText = formatMoney(listing.originalPriceMinor, listing.currency, locale);
  const hasDiscount = listing.askPriceMinor < listing.originalPriceMinor;
  const raceLabel = locale === 'ja' && listing.raceNameJa ? listing.raceNameJa : listing.raceNameEn;
  const time = formatLocalAndViewerTime(
    listing.firstRaceAt.toISOString(),
    listing.venueTimezone,
    locale,
  );
  const isHeld = listing.status === 'held';

  return (
    <li className="flex flex-col gap-4 py-5 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-[1.15rem] font-semibold text-ink">
            <ProperName nameEn={listing.raceNameEn} nameJa={listing.raceNameJa} locale={locale} />
          </h2>
          {isHeld ? (
            <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-ink px-2.5 py-0.5 text-[max(16px,0.9rem)] font-medium text-ink">
              {tCard('heldByAnother')}
            </span>
          ) : null}
        </div>
        <p className="text-base text-ink">
          <ProperName nameEn={listing.venueNameEn} nameJa={listing.venueNameJa} locale={locale} />
          {' · '}
          {formatRaceDate(listing.onDate, locale)}
        </p>
        <p className="text-[max(16px,0.9rem)] text-muted">
          {tCard('localTime', { time: time.local, tz: time.tz })}
          {time.viewer ? ` · ${tCard('viewerTime', { time: time.viewer })}` : ''}
        </p>
        <p className="text-base font-medium text-ink">
          {standLabel} · {seatText}
        </p>
      </div>

      <div className="flex shrink-0 flex-col items-start gap-3 min-[640px]:items-end">
        <div className="space-y-0.5 min-[640px]:text-right">
          <p className="text-[max(16px,0.9rem)] text-muted">{tCard('askingPrice')}</p>
          <p className="text-[1.35rem] font-semibold tabular-nums text-ink">{askText}</p>
          {hasDiscount ? (
            <p className="text-[max(16px,0.9rem)] text-muted tabular-nums line-through">
              {tCard('originalPrice', { price: originalText })}
            </p>
          ) : null}
        </div>
        <Link
          href={`/resale/${listing.id}`}
          transitionTypes={['nav-forward']}
          className={`${buttonClasses(isHeld ? 'quiet' : 'primary')} w-full min-[640px]:w-auto`}
        >
          {tCard('buyCta')}
          <span className="sr-only">
            {` ${raceLabel}, ${standLabel}, ${seatText}, ${askText}`}
          </span>
        </Link>
      </div>
    </li>
  );
}
