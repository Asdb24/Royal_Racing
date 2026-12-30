'use client';

import { useTranslations } from 'next-intl';
import type { CheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatStart } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { standNameKey } from '@/lib/stand-names';
import { inputClasses } from '@/ui/field';
import { CheckoutAddOnDayLabel, CheckoutBundleHeader, CheckoutItemDayLabel } from '@/ui/packages/checkout-bundle-helpers';
import { CheckoutResaleHeader } from '@/ui/resale/market-checkout-helpers';

function localizedAddOnName(
  item: { nameEn: string; nameJa: string; nameVi: string },
  locale: Locale,
): string {
  if (locale === 'ja') return item.nameJa;
  if (locale === 'vi') return item.nameVi;
  return item.nameEn;
}

export interface SectionSeatsAddOnsProps {
  data: CheckoutPageData;
  locale: Locale;
  addOnQty: Record<string, number>;
  onChangeQty: (raceDayAddOnId: number, quantity: number) => void;
}

function CheckoutAddOnsBlock({
  data,
  locale,
  addOnQty,
  onChangeQty,
}: SectionSeatsAddOnsProps) {
  const t = useTranslations('checkout');
  return (
    <div className="mt-6">
      <h3 className="text-[1.15rem] font-semibold text-ink">{t('addOnsHeading')}</h3>
      <p className="mt-1 max-w-[65ch] text-sm text-muted">{t('addOnsIntro')}</p>
      {data.addOnOptions.length === 0 ? (
        <p className="mt-3 text-base text-muted">{t('addOnsNone')}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {data.addOnOptions.map((opt) => {
            const name = localizedAddOnName(opt, locale);
            const qty = addOnQty[String(opt.raceDayAddOnId)] ?? 0;
            const maxSelectable = Math.min(opt.remaining, 10);
            const soldOut = maxSelectable === 0 && qty === 0;
            const selectId = `addon-${opt.raceDayAddOnId}`;
            return (
              <li
                key={opt.raceDayAddOnId}
                className="flex flex-wrap items-center justify-between gap-4 rounded-[6px] border border-rule bg-surface p-4"
              >
                <div className="min-w-0 flex-1">
                  <label htmlFor={selectId} className="block text-base font-semibold text-ink">
                    {name}
                  </label>
                  <p id={`${selectId}-meta`} className="mt-0.5 text-sm text-muted">
                    <CheckoutAddOnDayLabel isBundle={data.order.packageId != null} onDate={opt.onDate} locale={locale} />
                    {t(`addOnKind.${opt.kind}`)} ·{' '}
                    {t('addOnPriceEach', { price: formatMoney(opt.priceMinor, opt.currency, locale) })} ·{' '}
                    <span className={soldOut ? 'font-medium text-finish' : 'text-ink'}>
                      {soldOut ? t('addOnSoldOut') : t('addOnRemaining', { count: opt.remaining })}
                    </span>
                  </p>
                </div>
                <div className="w-[116px] shrink-0">
                  <select
                    id={selectId}
                    name={`addon_${opt.raceDayAddOnId}`}
                    aria-describedby={`${selectId}-meta`}
                    value={String(qty)}
                    disabled={soldOut}
                    onChange={(event) => onChangeQty(opt.raceDayAddOnId, Number(event.target.value))}
                    className={inputClasses(false)}
                  >
                    {Array.from({ length: Math.max(maxSelectable, qty) + 1 }, (_, n) => (
                      <option key={n} value={String(n)}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function SectionSeatsAddOns({
  data,
  locale,
  addOnQty,
  onChangeQty,
}: SectionSeatsAddOnsProps) {
  const t = useTranslations('checkout');
  const tResaleCheckout = useTranslations('resale.market.checkout');
  const tCourse = useTranslations('common.course');
  const isResale = data.order.resaleListingId != null;
  const raceTitle =
    locale === 'ja' ? (data.raceNameJa ?? data.raceNameEn) : data.raceNameEn;
  const venueTitle =
    locale === 'ja'
      ? (data.order.raceDay.venueNameJa ?? data.order.raceDay.venueNameEn)
      : data.order.raceDay.venueNameEn;
  const start = formatStart(
    data.order.raceDay.firstRaceAt,
    data.order.raceDay.venueTimezone,
    locale,
  );
  const tzAbbr = formatReadableTimeZoneAbbr(
    data.order.raceDay.firstRaceAt,
    data.order.raceDay.venueTimezone,
    locale,
  );

  return (
    <section
      aria-labelledby="checkout-step-1"
      className="border-t-[4px] border-ink pt-6"
    >
      <h2 id="checkout-step-1" className="text-[1.45rem] font-semibold text-ink">
        {isResale ? tResaleCheckout('step1Heading') : t('step1Heading')}
      </h2>

      <div className="mt-4 rounded-[6px] border border-rule bg-surface p-5">
        <CheckoutBundleHeader order={data.order} locale={locale} />
        <CheckoutResaleHeader isResale={isResale} />
        <p className="text-[1.2rem] font-semibold text-ink">{raceTitle}</p>
        {locale !== 'ja' && data.raceNameJa ? (
          <p lang="ja" className="mt-0.5 text-sm text-muted">
            {data.raceNameJa}
          </p>
        ) : null}
        <p className="mt-2 text-base text-muted">
          {venueTitle} · {formatRaceDate(data.order.raceDay.onDate, locale)}
        </p>
        <p className="mt-1 text-sm text-muted">
          {t('localTimeLabel', { time: start.local, tz: tzAbbr })}
          {start.viewer ? ` · ${t('viewerTimeLabel', { time: formatViewerTimeWithZone(data.order.raceDay.firstRaceAt, locale, start.viewer) })}` : ''}
        </p>

        <h3 className="mt-5 border-t border-rule pt-4 text-base font-semibold text-ink">
          {t('step1SeatsLabel')}
        </h3>
        <ul className="mt-3 divide-y divide-rule">
          {data.order.items.map((item) => {
            const standName = tCourse(standNameKey(item.standCode, data.order.raceDay.venueDirection));
            const seatLabel =
              item.standKind === 'reserved'
                ? t('standSeatFormat', {
                    stand: standName,
                    seat: t('seatLabel', { seat: `${item.row}${item.number}` }),
                  })
                : standName;
            return (
              <li
                key={item.orderItemId}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-base"
              >
                <span className="text-ink">
                  <CheckoutItemDayLabel isBundle={data.order.packageId != null} onDate={item.onDate} locale={locale} />
                  {seatLabel}
                </span>
                <span className="font-semibold tabular-nums text-ink">
                  {formatMoney(item.priceMinor, data.order.currency, locale)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {isResale ? (
        <p className="mt-4 max-w-[65ch] text-base text-muted">{tResaleCheckout('noAddOnsNote')}</p>
      ) : (
        <CheckoutAddOnsBlock data={data} locale={locale} addOnQty={addOnQty} onChangeQty={onChangeQty} />
      )}
    </section>
  );
}
