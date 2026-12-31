import { Fragment } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { AdminResaleListing } from '@/modules/resale';
import { buttonClasses } from '@/ui/button';
import { formatOperationalDateTime } from '../format-operational-time';

function BreakableEmail({ email }: { email: string }) {
  const parts = email.split(/([@.])/);
  return (
    <>
      {parts.map((part, idx) =>
        part === '@' || part === '.' ? (
          <Fragment key={idx}>
            {part}
            <wbr />
          </Fragment>
        ) : (
          <Fragment key={idx}>{part}</Fragment>
        ),
      )}
    </>
  );
}

const GRID_COLS =
  'min-[1200px]:grid min-[1200px]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1.25fr)_minmax(0,0.95fr)_minmax(0,1.1fr)_minmax(0,1.15fr)] min-[1200px]:gap-4';

export function AdminResaleList({ items }: { items: readonly AdminResaleListing[] }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.resale');
  const tStand = useTranslations('admin.stands');
  const tShared = useTranslations('admin.shared');

  if (items.length === 0) {
    return (
      <p className="border-y border-rule py-8 text-base text-muted">
        {t('noResults')}
      </p>
    );
  }

  return (
    <div className="border-t border-rule">
      <div
        aria-hidden="true"
        className={`hidden border-b border-rule py-3 text-sm font-semibold text-muted ${GRID_COLS}`}
      >
        <span>{t('table.listing')}</span>
        <span>{t('table.raceDay')}</span>
        <span>{t('table.seller')}</span>
        <span>{t('table.buyer')}</span>
        <span>{t('table.prices')}</span>
        <span>{t('table.action')}</span>
      </div>
      <ul className="list-none p-0">
        {items.map((item) => {
          const canCancel = item.status === 'listed' || item.status === 'held';
          return (
            <li
              key={item.id}
              data-resale-listing-id={item.id}
              className={`grid grid-cols-1 gap-3 border-b border-rule py-4 min-[1200px]:items-start ${GRID_COLS}`}
            >
              <div className="min-w-0">
                <p className="font-semibold text-ink tabular-nums">
                  <span className="font-medium text-ink min-[1200px]:sr-only">{t('table.listing')}: </span>
                  #{item.id}
                </p>
                <p className="text-sm font-medium text-ink">{t(`status.${item.status}`)}</p>
              </div>

              <div className="min-w-0">
                <p className="text-base text-ink tabular-nums">
                  <span className="font-medium text-ink min-[1200px]:sr-only">{t('table.raceDay')}: </span>
                  {formatRaceDate(item.onDate, locale)}
                </p>
                <p className="text-sm text-muted">
                  {tStand(item.standCode)} · {item.seatLabel ?? t('generalAdmission')}
                </p>
              </div>

              <div className="min-w-0">
                <p className="text-base text-ink tabular-nums">
                  <span className="font-medium text-ink min-[1200px]:sr-only">{t('table.seller')}: </span>
                  <Link
                    href={`/admin/orders/${encodeURIComponent(item.sellerOrderCode)}`}
                    className="inline-flex min-h-[44px] items-center break-words font-medium text-ink underline hover:text-turf"
                  >
                    {item.sellerOrderCode}
                  </Link>
                </p>
                <p className="break-words text-sm text-muted">
                  {item.sellerEmail ? <BreakableEmail email={item.sellerEmail} /> : tShared('emptyDash')}
                </p>
              </div>

              <div className="min-w-0">
                <p className="text-base text-ink tabular-nums">
                  <span className="font-medium text-ink min-[1200px]:sr-only">{t('table.buyer')}: </span>
                  {item.buyerOrderCode ? (
                    <Link
                      href={`/admin/orders/${encodeURIComponent(item.buyerOrderCode)}`}
                      className="inline-flex min-h-[44px] items-center break-words font-medium text-ink underline hover:text-turf"
                    >
                      {item.buyerOrderCode}
                    </Link>
                  ) : (
                    tShared('emptyDash')
                  )}
                </p>
              </div>

              <div className="min-w-0 tabular-nums">
                <p className="text-base font-semibold text-ink">
                  <span className="font-medium text-ink min-[1200px]:sr-only">{t('table.prices')}: </span>
                  {formatMoney(item.askPriceMinor, item.currency, locale)}
                </p>
                <p className="text-sm text-muted">
                  {t('originalPriceLabel')}: {formatMoney(item.originalPriceMinor, item.currency, locale)}
                </p>
              </div>

              <div className="min-w-0">
                {canCancel ? (
                  item.demoProtected ? (
                    <p className="break-words text-sm text-muted">{t('demoRealProtected')}</p>
                  ) : (
                    <Link
                      href={`/admin/resale/${item.id}/cancel`}
                      aria-label={`${t('cancelLink')} #${item.id}`}
                      className={`${buttonClasses('quiet')} w-full min-[1200px]:w-auto min-[1200px]:px-3`}
                    >
                      {t('cancelLink')}
                    </Link>
                  )
                ) : (
                  <span className="text-sm text-muted">{tShared('emptyDash')}</span>
                )}
              </div>

              <div className="flex min-w-0 flex-wrap gap-x-6 gap-y-1 text-sm text-muted tabular-nums min-[1200px]:col-span-full">
                <p>
                  {t('listedAtLabel')}: {formatOperationalDateTime(item.listedAt, locale)}
                </p>
                {item.holdExpiresAt ? (
                  <p>
                    {t('holdExpiresLabel')}: {formatOperationalDateTime(item.holdExpiresAt, locale)}
                  </p>
                ) : null}
                {item.soldAt ? (
                  <p>
                    {t('soldAtLabel')}: {formatOperationalDateTime(item.soldAt, locale)}
                  </p>
                ) : item.resolvedAt ? (
                  <p>
                    {t('resolvedAtLabel')}: {formatOperationalDateTime(item.resolvedAt, locale)}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
