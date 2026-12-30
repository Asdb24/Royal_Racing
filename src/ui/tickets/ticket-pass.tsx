'use client';

import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { dateInZone, formatRaceDate, formatShortDate, formatStart } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { standNameKey } from '@/lib/stand-names';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { BundleTicketNote } from '@/ui/packages/bundle-ticket-note';
import { getTicketCardResaleNoteKey } from '@/ui/resale/seller-ticket-eligibility';
import { SellerTicketPanel } from '@/ui/resale/seller-ticket-panel';
import { TicketActions, TicketStub } from './ticket-pass-parts';
import styles from './ticket-pass.module.css';

export interface TicketPassProps {
  ticket: EnrichedTicketItem;
  locale: Locale;
  justCancelled: boolean;
  onCancelled: (ticketCode: string, refundMinor: number) => void;
  viewerIsDemo?: boolean;
  viewerEmailVerified?: boolean;
  nowMs?: number;
  onTransferChanged?: (message: string) => void;
  withdrawAction?: (formData: FormData) => void;
  isWithdrawing?: boolean;
}

function cancelUnavailableNote(
  ticket: TicketPassProps['ticket'],
  isCancelled: boolean,
  t: ReturnType<typeof useTranslations<'tickets'>>,
  tResale: ReturnType<typeof useTranslations<'resale.sell'>>,
): string | null {
  if (ticket.raceDayStatus === 'cancelled') return t('cancelUnavailableOrganiser');
  if (isCancelled || ticket.refundQuote.allowed) return null;
  if (ticket.refundQuote.reason === 'transfer_pending') return null;
  if (ticket.refundQuote.reason === 'ticket_on_resale') {
    return ticket.activeResaleStatus === 'held' ? null : tResale('cancelNote.ticketOnResale');
  }
  if (ticket.refundQuote.reason === 'last_ticket_with_add_ons') return tResale('cancelNote.lastTicketWithAddOns');
  if (ticket.refundQuote.reason === 'bundle_cancel_whole') return null;
  if (ticket.refundQuote.reason === 'not_original_buyer') return null;
  if (ticket.refundQuote.reason === 'organiser_full_refund') return t('cancelUnavailableOrganiser');
  if (ticket.refundQuote.reason === 'race_day_finished') return t('cancelUnavailableFinished');
  if (ticket.status === 'used') return t('cancelUnavailableUsed');
  return t('cancelUnavailableTooLate', { hours: ticket.partialBeforeHours });
}

function ticketBadgeText(
  isCancelled: boolean,
  isPendingTransfer: boolean,
  activeResaleStatus: 'listed' | 'held' | null | undefined,
  status: EnrichedTicketItem['status'],
  t: ReturnType<typeof useTranslations<'tickets'>>,
  tTransfer: ReturnType<typeof useTranslations<'transfer'>>,
  tResale: ReturnType<typeof useTranslations<'resale.sell'>>,
): string {
  if (isCancelled) return t('status.cancelled');
  if (isPendingTransfer) return tTransfer('badgePending');
  if (activeResaleStatus === 'held') return tResale('badgeHeld');
  if (activeResaleStatus === 'listed') return tResale('badgeListed');
  return t(`status.${status}`);
}

function TicketResaleNote({
  resaleNoteKey,
  ticket,
  tResale,
}: {
  resaleNoteKey: NonNullable<ReturnType<typeof getTicketCardResaleNoteKey>>;
  ticket: TicketPassProps['ticket'];
  tResale: ReturnType<typeof useTranslations<'resale.sell'>>;
}) {
  const messageKey =
    resaleNoteKey === 'lastTicketWithAddOns' &&
    !ticket.refundQuote.allowed &&
    ticket.refundQuote.reason === 'last_ticket_with_add_ons'
      ? ('ineligible.lastTicketWithAddOnsOtherListed' as const)
      : (`ineligible.${resaleNoteKey}` as const);
  return (
    <p className="text-[max(16px,0.9rem)] text-muted">
      {tResale(messageKey, { minutes: ticket.salesCloseMinutes ?? 60 })}
      {resaleNoteKey === 'emailNotVerified' ? (
        <>
          {' '}
          <Link
            href="/verify"
            className="inline-flex min-h-[44px] items-center font-medium text-ink underline underline-offset-4 hover:text-turf"
          >
            {tResale('verifyEmailLink')}
          </Link>
        </>
      ) : null}
    </p>
  );
}

export function TicketPass({
  ticket,
  locale,
  justCancelled,
  onCancelled,
  viewerIsDemo = false,
  viewerEmailVerified = true,
  nowMs,
  onTransferChanged,
  withdrawAction = () => {},
  isWithdrawing = false,
}: TicketPassProps) {
  const t = useTranslations('tickets');
  const tTransfer = useTranslations('transfer');
  const tResale = useTranslations('resale.sell');
  const raceTitle = locale === 'ja' ? (ticket.raceNameJa ?? ticket.raceNameEn) : ticket.raceNameEn;
  const venueTitle = locale === 'ja' ? (ticket.venueNameJa ?? ticket.venueNameEn) : ticket.venueNameEn;
  const start = formatStart(ticket.firstRaceAt, ticket.venueTimezone, locale);
  const tzAbbr = formatReadableTimeZoneAbbr(ticket.firstRaceAt, ticket.venueTimezone, locale);
  const standName = useTranslations('common.course')(standNameKey(ticket.standCode, ticket.venueDirection));
  const seatText = ticket.standKind === 'reserved' && ticket.seatLabel ? ticket.seatLabel : t('generalAdmission');
  const isRaceDayCancelled = ticket.raceDayStatus === 'cancelled';
  const isCancelled = justCancelled || ticket.status === 'cancelled' || isRaceDayCancelled;
  const isOriginalBuyer = ticket.isOriginalBuyer ?? true;
  const isPendingTransfer = !isCancelled && ticket.pendingTransfer !== null;
  const isOnResale = !isCancelled && (ticket.activeResaleStatus === 'listed' || ticket.activeResaleStatus === 'held');
  const dayOpenForTransfer =
    ticket.raceDayStatus !== 'cancelled' &&
    ticket.raceDayStatus !== 'finished' &&
    (nowMs === undefined || ticket.firstRaceAt.getTime() > nowMs);
  const canSendTransfer =
    ticket.packageId === null && isOriginalBuyer && !isCancelled && ticket.status === 'valid' && !isPendingTransfer && !isOnResale && dayOpenForTransfer;
  const resaleEligibility = {
    isOriginalBuyer, isCancelled, status: ticket.status, packageId: ticket.packageId,
    hasPendingTransfer: isPendingTransfer, activeResaleStatus: ticket.activeResaleStatus,
    blocksLastTicketWithAddOns: ticket.blocksLastTicketWithAddOns, raceDayStatus: ticket.raceDayStatus,
    salesCloseAt: ticket.salesCloseAt, firstRaceAt: ticket.firstRaceAt, nowMs, viewerEmailVerified,
  };
  const resaleNoteKey = getTicketCardResaleNoteKey(resaleEligibility);
  const canSell = !isOnResale && resaleNoteKey === null && dayOpenForTransfer && !isCancelled && ticket.status === 'valid';
  const unavailableNote = cancelUnavailableNote(ticket, isCancelled, t, tResale);

  return (
    <article
      aria-label={`${raceTitle}, ${standName}, ${seatText}`}
      className={styles.pass}
      data-ticket-code={ticket.code}
      data-ticket-status={isCancelled ? 'cancelled' : ticket.status}
    >
      <div className={styles.mainBody}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex rounded-[4px] border px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold ${
                  isCancelled
                    ? 'border-finish bg-surface text-finish'
                    : isPendingTransfer || isOnResale
                      ? 'border-ink bg-surface text-ink'
                      : ticket.status === 'valid'
                        ? 'border-ink bg-ink text-paper'
                        : 'border-ink bg-surface text-ink'
                }`}
              >
                {ticketBadgeText(isCancelled, isPendingTransfer, ticket.activeResaleStatus, ticket.status, t, tTransfer, tResale)}
              </span>
              {!isOriginalBuyer ? (
                <span className="inline-flex rounded-[4px] border border-field bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] font-medium text-ink">
                  {ticket.transferredFromName
                    ? tTransfer('badgeReceived', { name: ticket.transferredFromName })
                    : tTransfer('badgeReceivedUnknown')}
                </span>
              ) : ticket.orderCode ? (
                <span className="font-mono text-[max(16px,0.9rem)] text-muted">
                  {t('orderLabel')}: {ticket.orderCode}
                </span>
              ) : null}
            </div>
            <h3 className="mt-2.5 text-[clamp(1.35rem,2.5vw,1.7rem)] font-semibold leading-snug text-ink">{raceTitle}</h3>
            {locale !== 'ja' &&
            ticket.raceNameJa &&
            ticket.raceNameJa !== ticket.venueNameJa &&
            ticket.raceNameJa !== ticket.raceNameEn ? (
              <p lang="ja" className="mt-0.5 text-[max(16px,0.9rem)] text-muted">
                {ticket.raceNameJa}
              </p>
            ) : null}
            <p className="mt-1.5 text-base font-medium text-ink">{venueTitle}</p>
            <p className="mt-0.5 text-base text-muted">
              {formatRaceDate(ticket.onDate, locale)} · {t('localTime', { time: start.local, tz: tzAbbr })}
            </p>
            {start.viewer ? (
              <p className="text-base text-muted">
                {t('viewerTime', { time: formatViewerTimeWithZone(ticket.firstRaceAt, locale, start.viewer) })}
              </p>
            ) : null}
          </div>
          <div className="hidden shrink-0 min-[460px]:block">
            <Course surfaceOrder={sourcedSurfaceOrder(ticket.venueSlug)} surfaces={ticket.venueSurface} direction={ticket.venueDirection} size="mini" decorative />
          </div>
        </div>
        <dl className={`grid grid-cols-2 gap-4 border-t border-rule pt-4 ${isOriginalBuyer ? 'min-[560px]:grid-cols-3' : ''}`}>
          <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('standLabel')}</dt><dd className="text-base font-semibold text-ink">{standName}</dd></div>
          <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('seatLabel')}</dt><dd className="text-base font-semibold tabular-nums text-ink">{seatText}</dd></div>
          {isOriginalBuyer ? (
            <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('pricePaid')}</dt><dd className="text-base font-semibold tabular-nums text-ink">{formatMoney(ticket.priceMinor, ticket.currency, locale)}</dd></div>
          ) : null}
        </dl>
        {isCancelled && ticket.cancelledAt ? (
          <p className="text-[max(16px,0.9rem)] text-muted">
            {t('cancelledAt', { date: formatShortDate(dateInZone(ticket.cancelledAt, ticket.venueTimezone), locale) })}
          </p>
        ) : null}
        {isOnResale ? (
          <SellerTicketPanel
            ticket={ticket}
            locale={locale}
            withdrawAction={withdrawAction}
            isWithdrawing={isWithdrawing}
          />
        ) : null}
        {unavailableNote ? <p className="text-[max(16px,0.9rem)] text-muted">{unavailableNote}</p> : null}
        {resaleNoteKey ? (
          <TicketResaleNote resaleNoteKey={resaleNoteKey} ticket={ticket} tResale={tResale} />
        ) : null}
        <BundleTicketNote ticket={ticket} isCancelled={isCancelled} isOriginalBuyer={isOriginalBuyer} />
        <TicketActions
          ticket={ticket}
          locale={locale}
          isCancelled={isCancelled}
          isOriginalBuyer={isOriginalBuyer}
          viewerIsDemo={viewerIsDemo}
          viewerEmailVerified={viewerEmailVerified}
          canSendTransfer={canSendTransfer}
          canSell={canSell}
          onCancelled={onCancelled}
          onTransferChanged={onTransferChanged}
        />
      </div>
      <TicketStub ticket={ticket} isCancelled={isCancelled} justCancelled={justCancelled} />
    </article>
  );
}
