'use client';

import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';

export function BundleTicketNote({
  ticket,
  isCancelled,
  isOriginalBuyer,
}: {
  ticket: Pick<EnrichedTicketItem, 'packageId' | 'orderCode' | 'status'>;
  isCancelled: boolean;
  isOriginalBuyer: boolean;
}) {
  const t = useTranslations('packages');
  if (ticket.packageId == null || !isOriginalBuyer || isCancelled || ticket.status !== 'valid') {
    return null;
  }

  return (
    <p className="text-[max(16px,0.9rem)] text-muted">
      {t('ticketCannotTransferOrCancelAlone')}{' '}
      {ticket.orderCode ? (
        <Link
          href={`/tickets/bundle/${encodeURIComponent(ticket.orderCode)}/cancel`}
          className="inline-flex min-h-[44px] items-center font-medium text-ink underline underline-offset-4 hover:text-turf"
        >
          {t('cancelWholeLink')}
        </Link>
      ) : null}
    </p>
  );
}
