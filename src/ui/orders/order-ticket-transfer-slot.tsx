'use client';

import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import type { OrderItemTransferInfo } from '@/app/[locale]/orders/[code]/order-page-data';
import type { Locale } from '@/i18n/routing';
import { RecallTransferForm } from '@/ui/transfer/recall-transfer-form';
import { SendTransferDialog } from '@/ui/transfer/send-transfer-dialog';

export interface OrderTicketTransferSlotProps {
  orderCode: string;
  ticketCode: string;
  venueTimezone: string;
  locale: Locale;
  transfer: OrderItemTransferInfo | undefined;
  isTransferredOut: boolean;
  hasPendingTransfer: boolean;
  viewerIsDemo: boolean;
  viewerEmailVerified: boolean;
  onTransferChanged?: (message: string) => void;
}

export function OrderTicketTransferSlot({
  orderCode,
  ticketCode,
  venueTimezone,
  locale,
  transfer,
  isTransferredOut,
  hasPendingTransfer,
  viewerIsDemo,
  viewerEmailVerified,
  onTransferChanged,
}: OrderTicketTransferSlotProps) {
  const t = useTranslations('transfer');
  const router = useRouter();
  const handleDone = (message: string) => {
    onTransferChanged?.(message);
    router.refresh();
  };

  if (hasPendingTransfer && transfer?.pendingTransfer) {
    return (
      <RecallTransferForm
        transferId={transfer.pendingTransfer.id}
        toEmailMasked={transfer.pendingTransfer.toEmailMasked}
        expiresAt={transfer.pendingTransfer.expiresAt}
        venueTimezone={venueTimezone}
        locale={locale}
        orderCode={orderCode}
        redirectTo={`/orders/${encodeURIComponent(orderCode)}`}
        onRecalled={handleDone}
      />
    );
  }

  if (isTransferredOut) {
    return (
      <div className="space-y-1 border-t border-rule pt-4">
        <p className="text-base font-semibold text-ink">
          {transfer?.acceptedTransfer?.recipientDeleted
            ? t('recipientDeletedNote')
            : transfer?.acceptedTransfer
              ? t('sentToOnOrder', { email: transfer.acceptedTransfer.toEmailMasked })
              : t('sentLabel')}
        </p>
        <p className="text-[max(16px,0.9rem)] text-muted">{t('noQrSentNote')}</p>
      </div>
    );
  }

  if (transfer?.canTransfer) {
    return (
      <div className="space-y-2 border-t border-rule pt-4">
        <SendTransferDialog
          ticketCode={ticketCode}
          locale={locale}
          viewerIsDemo={viewerIsDemo}
          viewerEmailVerified={viewerEmailVerified}
          orderCode={orderCode}
          onSent={handleDone}
        />
        {viewerIsDemo ? (
          <p className="text-[max(16px,0.9rem)] text-muted">{t('demoNote')}</p>
        ) : null}
      </div>
    );
  }

  return null;
}
