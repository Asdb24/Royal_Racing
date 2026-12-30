import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { ActiveResaleStatus, OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { standNameKey } from '@/lib/stand-names';
import { buttonClasses } from '@/ui/button';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { OrderBundleTicketLine, OrderTicketDayLine, resolveOrderItemRaceTitle } from '@/ui/packages/order-bundle-helpers';
import styles from './order-reveal.module.css';
import { OrderTicketTransferSlot } from './order-ticket-transfer-slot';

type OrderTicketItem = OrderPageData['order']['items'][number];

function TicketStatusRow({
  code,
  status,
  resaleStatus,
  qrUrl,
}: {
  code: string;
  status: NonNullable<OrderTicketItem['ticketStatus']>;
  resaleStatus: ActiveResaleStatus | null;
  qrUrl: string | undefined;
}) {
  const t = useTranslations('orders');
  const tResale = useTranslations('resale.sell');
  const badge = resaleStatus
    ? tResale(resaleStatus === 'held' ? 'badgeHeld' : 'badgeListed')
    : t(`ticketStatus.${status}`);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-dashed border-field pt-4">
      <span
        className={`inline-flex rounded-[4px] border bg-surface px-2.5 py-0.5 text-[max(16px,0.9rem)] font-medium ${
          status === 'cancelled' ? 'border-finish text-finish' : 'border-ink text-ink'
        }`}
      >
        {badge}
      </span>
      {qrUrl ? (
        <div className={`${styles.qrReveal} rounded-[4px] border border-rule bg-white p-1.5`}>
          <Image
            src={qrUrl}
            alt={t('ticketQrAlt', { code })}
            width={132}
            height={132}
            unoptimized
            style={{ imageRendering: 'pixelated' }}
            className="block h-[132px] w-[132px]"
          />
        </div>
      ) : null}
      {resaleStatus ? (
        <p className="basis-full text-base text-ink">
          {tResale('stubHiddenNote')}{' '}
          <Link href="/tickets" className="inline-flex min-h-[44px] items-center font-medium underline hover:text-turf">
            {tResale('account.manageOnTickets')}
            <span className="sr-only"> {code}</span>
          </Link>
        </p>
      ) : null}
    </div>
  );
}

export function OrderTicketCard({
  item,
  data,
  locale,
  viewerIsDemo,
  viewerEmailVerified,
  onTransferChanged,
}: {
  item: OrderTicketItem;
  data: OrderPageData;
  locale: Locale;
  viewerIsDemo: boolean;
  viewerEmailVerified: boolean;
  onTransferChanged: (message: string) => void;
}) {
  const t = useTranslations('orders');
  const tCourse = useTranslations('common.course');
  const { raceDay } = data.order;
  const code = item.ticketCode!;
  const status = item.ticketStatus ?? 'valid';
  const transfer = data.ticketTransfersByItemId[item.orderItemId];
  const resaleStatus = status === 'valid' ? (transfer?.resaleStatus ?? null) : null;
  const isUsable = status === 'valid' && !item.isTransferredOut && !item.hasPendingTransfer && !resaleStatus;
  const venueTitle = locale === 'ja' ? (raceDay.venueNameJa ?? raceDay.venueNameEn) : raceDay.venueNameEn;
  const standName = tCourse(standNameKey(item.standCode, raceDay.venueDirection));

  return (
    <li
      data-reveal-item="1"
      className={`${styles.ticketReveal} flex flex-col justify-between gap-4 rounded-[6px] border-2 border-ink bg-surface p-5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-[9rem]">
          <p className="text-lg font-semibold text-ink">{resolveOrderItemRaceTitle(data, item.raceDayId, locale)}</p>
          <OrderTicketDayLine onDate={item.onDate} venueTitle={venueTitle} locale={locale} />
          <p className="mt-2 text-base font-medium text-ink">
            {item.standKind === 'reserved' ? `${standName} · ${t('seatLabel', { seat: `${item.row}${item.number}` })}` : standName}
          </p>
          <p className="mt-1 break-all font-mono text-[max(16px,0.9rem)] text-muted">{code}</p>
        </div>
        <Course
          surfaceOrder={sourcedSurfaceOrder(data.venueSlug)}
          surfaces={data.venueSurface}
          direction={data.venueDirection}
          size="mini"
          decorative
        />
      </div>

      <TicketStatusRow code={code} status={status} resaleStatus={resaleStatus} qrUrl={isUsable ? data.ticketQrUrls[code] : undefined} />

      {isUsable ? (
        <a href={`/api/tickets/${encodeURIComponent(code)}/calendar?locale=${locale}`} className={buttonClasses('quiet')}>
          {t('calendarLink')}
        </a>
      ) : null}

      <OrderBundleTicketLine isBundle={data.order.packageId != null} orderCode={data.order.code} status={status} />
      <OrderTicketTransferSlot
        orderCode={data.order.code}
        ticketCode={code}
        venueTimezone={raceDay.venueTimezone}
        locale={locale}
        transfer={transfer}
        isTransferredOut={Boolean(item.isTransferredOut)}
        hasPendingTransfer={Boolean(item.hasPendingTransfer)}
        viewerIsDemo={viewerIsDemo}
        viewerEmailVerified={viewerEmailVerified}
        onTransferChanged={onTransferChanged}
      />
    </li>
  );
}
