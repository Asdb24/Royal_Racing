'use client';

import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { SubmitButton } from '@/ui/submit-button';
import { formatTransferDateTime } from '@/ui/transfer/format-transfer-time';

export interface SellerTicketPanelProps {
  ticket: EnrichedTicketItem;
  locale: Locale;
  withdrawAction: (formData: FormData) => void;
  isWithdrawing: boolean;
}

/** Every row waits while one ticket is taken off sale, but only that ticket says so. */
function WithdrawButton({ ticketCode, isWithdrawing }: { ticketCode: string; isWithdrawing: boolean }) {
  const t = useTranslations('resale.sell');
  const { pending } = useFormStatus();
  return (
    <SubmitButton variant="quiet" pending={isWithdrawing} className="w-full min-[640px]:w-auto">
      {pending ? t('withdrawing') : t('withdrawCta')}
      <span className="sr-only"> {ticketCode}</span>
    </SubmitButton>
  );
}

export function SellerTicketPanel({
  ticket,
  locale,
  withdrawAction,
  isWithdrawing,
}: SellerTicketPanelProps) {
  const t = useTranslations('resale.sell');
  const listingId = ticket.activeResaleId;
  const status = ticket.activeResaleStatus;
  if (!listingId || (status !== 'listed' && status !== 'held')) {
    return null;
  }

  const askText = formatMoney(ticket.activeResaleAskMinor ?? ticket.priceMinor, ticket.currency, locale);
  const originalText = formatMoney(ticket.priceMinor, ticket.currency, locale);
  const holdUntil = ticket.activeResaleHoldExpiresAt
    ? formatTransferDateTime(ticket.activeResaleHoldExpiresAt, ticket.venueTimezone, locale)
    : null;

  return (
    <div className="flex flex-col gap-3 border-l-4 border-field bg-paper px-4 py-3 min-[640px]:flex-row min-[640px]:items-center min-[640px]:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="text-base font-semibold text-ink tabular-nums">
          {t('listedPriceLine', { price: askText, original: originalText })}
        </p>
        <p className="text-base text-muted">{t('codeHiddenNote')}</p>
        {status === 'held' && holdUntil ? (
          <p className="text-base font-medium text-ink">
            {t('buyerPayingLine', { time: holdUntil })}
          </p>
        ) : null}
      </div>

      {status === 'listed' ? (
        <form action={withdrawAction} className="shrink-0">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="listingId" value={String(listingId)} />
          <WithdrawButton ticketCode={ticket.code} isWithdrawing={isWithdrawing} />
        </form>
      ) : null}
    </div>
  );
}
