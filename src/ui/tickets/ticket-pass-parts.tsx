'use client';

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { RecallTransferForm } from '@/ui/transfer/recall-transfer-form';
import { ReturnTicketDialog } from '@/ui/transfer/return-ticket-dialog';
import { SendTransferDialog } from '@/ui/transfer/send-transfer-dialog';
import { CancelTicketDialog } from './cancel-ticket-dialog';
import styles from './ticket-pass.module.css';

export function TicketStub({
  ticket,
  isCancelled,
  justCancelled,
}: {
  ticket: EnrichedTicketItem;
  isCancelled: boolean;
  justCancelled: boolean;
}) {
  const t = useTranslations('tickets');
  const tTransfer = useTranslations('transfer');
  const tResale = useTranslations('resale.sell');
  const isPendingTransfer = !isCancelled && ticket.pendingTransfer !== null;
  const isOnResale = !isCancelled && (ticket.activeResaleStatus === 'listed' || ticket.activeResaleStatus === 'held');
  const showActiveQr = !isCancelled && !isPendingTransfer && !isOnResale && ticket.status === 'valid' && ticket.qrDataUrl;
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
      ) : isPendingTransfer ? (
        <p className="max-w-[200px] text-center text-[max(16px,0.9rem)] font-medium text-ink">
          {tTransfer('qrPausedNote')}
        </p>
      ) : isOnResale ? (
        <p className="max-w-[200px] text-center text-[max(16px,0.9rem)] font-medium text-ink">
          {tResale('stubHiddenNote')}
        </p>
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

export function TicketActions({
  ticket,
  locale,
  isCancelled,
  isOriginalBuyer,
  viewerIsDemo,
  viewerEmailVerified,
  canSendTransfer,
  canSell,
  onCancelled,
  onTransferChanged,
}: {
  ticket: EnrichedTicketItem;
  locale: Locale;
  isCancelled: boolean;
  isOriginalBuyer: boolean;
  viewerIsDemo: boolean;
  viewerEmailVerified: boolean;
  canSendTransfer: boolean;
  canSell: boolean;
  onCancelled: (ticketCode: string, refundMinor: number) => void;
  onTransferChanged?: (message: string) => void;
}) {
  const t = useTranslations('tickets');
  const tTransfer = useTranslations('transfer');
  const tResale = useTranslations('resale.sell');
  const pending = ticket.pendingTransfer;

  if (pending && !isCancelled) {
    return (
      <div className={`space-y-3 ${styles.noPrint}`}>
        <RecallTransferForm
          transferId={pending.id}
          toEmailMasked={pending.toEmailMasked}
          expiresAt={pending.expiresAt}
          venueTimezone={ticket.venueTimezone}
          locale={locale}
          orderCode={ticket.orderCode || undefined}
          redirectTo="/tickets"
          onRecalled={onTransferChanged}
        />
        <div className={styles.actionsRow}>
          {isOriginalBuyer
            ? ticket.invoiceLinks.map((inv) => (
                <a
                  key={inv.number}
                  href={`/api/invoices/${encodeURIComponent(inv.number)}?locale=${locale}`}
                  className={buttonClasses('quiet')}
                >
                  {inv.kind === 'adjustment'
                    ? t('downloadAdjustment', { number: inv.number })
                    : t('downloadInvoice', { number: inv.number })}
                </a>
              ))
            : null}
          {isOriginalBuyer && ticket.orderCode ? (
            <Link href={`/orders/${ticket.orderCode}`} className={buttonClasses('quiet')}>
              {t('viewOrder')}
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${styles.noPrint}`}>
      <div className={styles.actionsRow}>
        {!isCancelled && ticket.status === 'valid' ? (
          <a
            href={`/api/tickets/${encodeURIComponent(ticket.code)}/calendar?locale=${locale}`}
            className={buttonClasses('quiet')}
          >
            {t('addToCalendar')}
          </a>
        ) : null}
        {canSell ? (
          <Link href={`/tickets/${encodeURIComponent(ticket.code)}/sell`} className={buttonClasses('quiet')}>
            {tResale('cta')}
            <span className="sr-only"> {ticket.code}</span>
          </Link>
        ) : null}
        {canSendTransfer ? (
          <SendTransferDialog
            ticketCode={ticket.code}
            locale={locale}
            viewerIsDemo={viewerIsDemo}
            viewerEmailVerified={viewerEmailVerified}
            orderCode={ticket.orderCode || undefined}
            onSent={onTransferChanged}
          />
        ) : null}
        {!isOriginalBuyer && !isCancelled && ticket.canReturn ? (
          <ReturnTicketDialog
            ticketCode={ticket.code}
            locale={locale}
            onReturned={onTransferChanged}
          />
        ) : null}
        {isOriginalBuyer
          ? ticket.invoiceLinks.map((inv) => (
              <a
                key={inv.number}
                href={`/api/invoices/${encodeURIComponent(inv.number)}?locale=${locale}`}
                className={buttonClasses('quiet')}
              >
                {inv.kind === 'adjustment'
                  ? t('downloadAdjustment', { number: inv.number })
                  : t('downloadInvoice', { number: inv.number })}
              </a>
            ))
          : null}
        {isOriginalBuyer && ticket.orderCode ? (
          <Link href={`/orders/${ticket.orderCode}`} className={buttonClasses('quiet')}>
            {t('viewOrder')}
          </Link>
        ) : null}
        {isOriginalBuyer && !isCancelled && ticket.status === 'valid' && ticket.refundQuote.allowed ? (
          <CancelTicketDialog ticket={ticket} locale={locale} onCancelled={onCancelled} />
        ) : null}
      </div>
      {canSendTransfer && viewerIsDemo ? (
        <p className="text-[max(16px,0.9rem)] text-muted">{tTransfer('demoNote')}</p>
      ) : null}
    </div>
  );
}
