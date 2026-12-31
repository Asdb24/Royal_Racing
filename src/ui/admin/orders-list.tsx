import { Fragment } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { dateInZone, formatShortDate, viewerTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { AdminOrderSummary } from '@/modules/admin';
import { buttonClasses } from '@/ui/button';
import { AdminProperName } from './admin-proper-name';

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
  'min-[1200px]:grid min-[1200px]:grid-cols-[minmax(0,1.05fr)_minmax(0,1.45fr)_minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.8fr)] min-[1200px]:gap-4';

export function OrdersList({ items }: { items: readonly AdminOrderSummary[] }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.orders');
  const tStatus = useTranslations('admin.orderStatus');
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
        <span>{t('table.code')}</span>
        <span>{t('table.buyer')}</span>
        <span>{t('table.raceDay')}</span>
        <span>{t('table.status')}</span>
        <span>{t('table.total')}</span>
        <span>{t('table.action')}</span>
      </div>
      <ul className="list-none p-0">
        {items.map((item) => (
          <li
            key={item.id}
            className={`grid grid-cols-1 gap-3 border-b border-rule py-4 min-[1200px]:items-center ${GRID_COLS}`}
          >
            <div className="min-w-0">
              <p className="font-semibold text-ink tabular-nums">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.code')}:{' '}
                </span>
                {item.code}
              </p>
              <time
                dateTime={item.createdAt.toISOString()}
                className="block text-sm text-muted tabular-nums"
              >
                {formatShortDate(dateInZone(item.createdAt, viewerTimeZone(locale)), locale)}
              </time>
            </div>

            <div className="min-w-0">
              <p className="break-words text-base text-ink" dir="auto">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.buyer')}:{' '}
                </span>
                {item.buyerName ?? tShared('emptyDash')}
              </p>
              <p className="break-words text-sm text-muted">
                {item.buyerEmail ? (
                  <BreakableEmail email={item.buyerEmail} />
                ) : (
                  tShared('emptyDash')
                )}
              </p>
            </div>

            <div className="min-w-0">
              <p className="break-words text-base text-ink">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.raceDay')}:{' '}
                </span>
                <AdminProperName
                  nameEn={item.venueNameEn}
                  nameJa={item.venueNameJa}
                  locale={locale}
                />
              </p>
              <p className="text-sm text-muted tabular-nums">
                {formatShortDate(item.onDate, locale)}
                {' · '}
                {t('ticketCount', { count: item.ticketCount })}
              </p>
            </div>

            <div className="min-w-0">
              <p className="break-words text-base font-medium text-ink">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.status')}:{' '}
                </span>
                {tStatus(item.status)}
              </p>
              {item.refundCount > 0 ? (
                <p className="text-sm text-muted tabular-nums">
                  {t('refundCount', { count: item.refundCount })}
                </p>
              ) : null}
            </div>

            <p className="min-w-0 break-words text-base font-semibold text-ink tabular-nums">
              <span className="font-medium text-ink min-[1200px]:sr-only">
                {t('table.total')}:{' '}
              </span>
              {formatMoney(item.totalMinor, item.currency, locale)}
            </p>

            <div className="min-w-0">
              <Link
                href={`/admin/orders/${item.code}`}
                aria-label={`${t('viewLink')} ${item.code}`}
                className={`${buttonClasses('quiet')} w-full min-[1200px]:w-auto min-[1200px]:px-3`}
              >
                {t('viewLink')}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
