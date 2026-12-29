'use client';

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { dateInZone, formatRaceDate, formatShortDate, formatStart } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { standNameKey } from '@/lib/stand-names';
import { buttonClasses } from '@/ui/button';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { CancelTicketDialog } from './cancel-ticket-dialog';
import styles from './ticket-pass.module.css';

export interface TicketPassProps {
  ticket: EnrichedTicketItem;
  locale: Locale;
  justCancelled: boolean;
  onCancelled: (ticketCode: string, refundMinor: number) => void;
}

function TicketStub({
  ticket,
  isCancelled,
  justCancelled,
}: {
  ticket: EnrichedTicketItem;
  isCancelled: boolean;
  justCancelled: boolean;
}) {
  const t = useTranslations('tickets');
  const showActiveQr = !isCancelled && ticket.status === 'valid' && ticket.qrDataUrl;
  return (
    <div className={styles.stub}>
      <p className="text-[max(16px,0.9rem)] font-semibold text-muted">{t('stubLabel')}</p>
      {showActiveQr ? (
        <div className={styles.qrFrame}>
          <Image
            src={ticket.qrDataUrl!}
            alt={t('qrAlt', { code: ticket.code })}
            width={172}
            height={172}
            unoptimized
            className={styles.qrImage}
          />
        </div>
      ) : isCancelled ? (
        <div className="relative flex min-h-[184px] w-full max-w-[220px] items-center justify-center rounded-[4px] border border-rule bg-surface">
          <div
            aria-hidden="true"
            data-just-cancelled={justCancelled ? '1' : '0'}
            className={`${styles.qrCancelledFade} h-[120px] w-[120px] border-2 border-dashed border-field bg-paper`}
          />
          <span
            data-just-cancelled={justCancelled ? '1' : '0'}
            className={`${styles.cancelledStamp} absolute`}
          >
            {t('cancelledStamp')}
          </span>
        </div>
      ) : null}
      <div className={styles.stubMeta}>
        <p className="text-[max(16px,0.9rem)] text-muted">{t('stubCodeLabel')}</p>
        <p className="font-mono text-[max(16px,0.9rem)] font-semibold text-ink">{ticket.code}</p>
        {showActiveQr ? <p className="mt-1 text-[max(16px,0.9rem)] text-muted">{t('qrCaption')}</p> : null}
      </div>
    </div>
  );
}

function TicketActions({
  ticket,
  locale,
  isCancelled,
  onCancelled,
}: {
  ticket: EnrichedTicketItem;
  locale: Locale;
  isCancelled: boolean;
  onCancelled: (ticketCode: string, refundMinor: number) => void;
}) {
  const t = useTranslations('tickets');
  return (
    <div className={`${styles.actionsRow} ${styles.noPrint}`}>
      {!isCancelled && ticket.status === 'valid' ? (
        <a
          href={`/api/tickets/${encodeURIComponent(ticket.code)}/calendar?locale=${locale}`}
          className={buttonClasses('quiet')}
        >
          {t('addToCalendar')}
        </a>
      ) : null}
      {ticket.invoiceLinks.map((inv) => (
        <a
          key={inv.number}
          href={`/api/invoices/${encodeURIComponent(inv.number)}?locale=${locale}`}
          className={buttonClasses('quiet')}
        >
          {inv.kind === 'adjustment'
            ? t('downloadAdjustment', { number: inv.number })
            : t('downloadInvoice', { number: inv.number })}
        </a>
      ))}
      <Link href={`/orders/${ticket.orderCode}`} className={buttonClasses('quiet')}>
        {t('viewOrder')}
      </Link>
      {!isCancelled && ticket.status === 'valid' && ticket.refundQuote.allowed ? (
        <CancelTicketDialog ticket={ticket} locale={locale} onCancelled={onCancelled} />
      ) : null}
    </div>
  );
}

function cancelUnavailableNote(
  ticket: TicketPassProps['ticket'],
  isCancelled: boolean,
  t: ReturnType<typeof useTranslations<'tickets'>>,
): string | null {
  if (ticket.raceDayStatus === 'cancelled') return t('cancelUnavailableOrganiser');
  if (isCancelled || ticket.refundQuote.allowed) return null;
  if (ticket.refundQuote.reason === 'organiser_full_refund') return t('cancelUnavailableOrganiser');
  if (ticket.refundQuote.reason === 'race_day_finished') return t('cancelUnavailableFinished');
  if (ticket.status === 'used') return t('cancelUnavailableUsed');
  return t('cancelUnavailableTooLate', { hours: ticket.partialBeforeHours });
}

export function TicketPass({ ticket, locale, justCancelled, onCancelled }: TicketPassProps) {
  const t = useTranslations('tickets');
  const raceTitle = locale === 'ja' ? (ticket.raceNameJa ?? ticket.raceNameEn) : ticket.raceNameEn;
  const venueTitle = locale === 'ja' ? (ticket.venueNameJa ?? ticket.venueNameEn) : ticket.venueNameEn;
  const start = formatStart(ticket.firstRaceAt, ticket.venueTimezone, locale);
  const tzAbbr = formatReadableTimeZoneAbbr(ticket.firstRaceAt, ticket.venueTimezone, locale);
  const standName = useTranslations('common.course')(standNameKey(ticket.standCode, ticket.venueDirection));
  const seatText = ticket.standKind === 'reserved' && ticket.seatLabel ? ticket.seatLabel : t('generalAdmission');
  const isRaceDayCancelled = ticket.raceDayStatus === 'cancelled';
  const isCancelled = justCancelled || ticket.status === 'cancelled' || isRaceDayCancelled;

  const unavailableNote = cancelUnavailableNote(ticket, isCancelled, t);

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
                    : ticket.status === 'valid'
                      ? 'border-ink bg-ink text-paper'
                      : 'border-ink bg-surface text-ink'
                }`}
              >
                {isCancelled ? t('status.cancelled') : t(`status.${ticket.status}`)}
              </span>
              <span className="font-mono text-[max(16px,0.9rem)] text-muted">{t('orderLabel')}: {ticket.orderCode}</span>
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
        <dl className="grid grid-cols-2 gap-4 border-t border-rule pt-4 min-[560px]:grid-cols-3">
          <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('standLabel')}</dt><dd className="text-base font-semibold text-ink">{standName}</dd></div>
          <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('seatLabel')}</dt><dd className="text-base font-semibold tabular-nums text-ink">{seatText}</dd></div>
          <div><dt className="text-[max(16px,0.9rem)] text-muted">{t('pricePaid')}</dt><dd className="text-base font-semibold tabular-nums text-ink">{formatMoney(ticket.priceMinor, ticket.currency, locale)}</dd></div>
        </dl>
        {isCancelled && ticket.cancelledAt ? (
          <p className="text-[max(16px,0.9rem)] text-muted">
            {t('cancelledAt', { date: formatShortDate(dateInZone(ticket.cancelledAt, ticket.venueTimezone), locale) })}
          </p>
        ) : null}
        {unavailableNote ? <p className="text-[max(16px,0.9rem)] text-muted">{unavailableNote}</p> : null}
        <TicketActions ticket={ticket} locale={locale} isCancelled={isCancelled} onCancelled={onCancelled} />
      </div>
      <TicketStub ticket={ticket} isCancelled={isCancelled} justCancelled={justCancelled} />
    </article>
  );
}
