'use client';

import { useActionState, useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import {
  INITIAL_CANCEL_STATE,
  type CancelTicketActionState,
} from '@/app/[locale]/tickets/action-types';
import { cancelTicketAction } from '@/app/[locale]/tickets/actions';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { standNameKey } from '@/lib/stand-names';
import type { TicketRefundQuote } from '@/modules/tickets';
import { Button } from '@/ui/button';
import { DialogTriggerLink, openDialogAtHeading } from '@/ui/dialog-trigger-link';
import { SubmitButton, guardFormSubmit } from '@/ui/submit-button';

export interface CancelTicketDialogProps {
  ticket: EnrichedTicketItem;
  locale: Locale;
  onCancelled: (ticketCode: string, refundMinor: number) => void;
}

function CancelDialogBody({
  ticket,
  locale,
  quote,
  amountChanged,
  state,
  isPending,
  formAction,
  onClose,
  alertRef,
}: {
  ticket: EnrichedTicketItem;
  locale: Locale;
  quote: TicketRefundQuote;
  amountChanged: boolean;
  state: CancelTicketActionState;
  isPending: boolean;
  formAction: (payload: FormData) => void;
  onClose: () => void;
  alertRef: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations('tickets');
  const raceTitle = locale === 'ja' ? (ticket.raceNameJa ?? ticket.raceNameEn) : ticket.raceNameEn;
  const standName = useTranslations('common.course')(standNameKey(ticket.standCode, ticket.venueDirection));
  const summaryText =
    ticket.standKind === 'reserved' && ticket.seatLabel
      ? t('cancelDialog.seatSummary', { race: raceTitle, stand: standName, seat: ticket.seatLabel })
      : `${raceTitle}, ${standName}`;

  return (
    <div className="space-y-4 p-4 min-[480px]:p-6">
      <h3 id={`cancel-title-${ticket.code}`} data-dialog-heading="" tabIndex={-1} className="text-[1.35rem] font-semibold text-ink">
        {t('cancelDialog.title', { code: ticket.code })}
      </h3>
      <p id={`cancel-summary-${ticket.code}`} className="text-base text-muted">{summaryText}</p>

      {amountChanged ? (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          aria-live="off"
          className="rounded-[6px] border-2 border-finish bg-surface p-4 text-ink focus-visible:outline-[3px] focus-visible:outline-ink"
        >
          <p className="font-semibold text-finish">{t('cancelDialog.amountChangedTitle')}</p>
          <p className="mt-1 text-base text-ink">
            {quote.allowed
              ? t('cancelDialog.amountChangedBody', {
                  amount: formatMoney(quote.amountMinor, ticket.currency, locale),
                  percent: Math.round(quote.bps / 100),
                })
              : t('cancelDialog.amountChangedNoRefund')}
          </p>
        </div>
      ) : null}

      {state.status === 'error' && state.message ? (
        <div
          ref={!amountChanged ? alertRef : undefined}
          tabIndex={-1}
          role="alert"
          aria-live="off"
          className="rounded-[6px] border-2 border-finish bg-surface p-3 text-base font-medium text-finish focus-visible:outline-[3px] focus-visible:outline-ink"
        >
          {state.message}
        </div>
      ) : null}

      {quote.allowed ? (
        <>
          <div id={`cancel-refund-${ticket.code}`} className="rounded-[6px] border border-ink bg-paper p-4">
            <p className="text-[max(16px,0.9rem)] text-muted">{t('cancelDialog.refundAmountLabel')}</p>
            <p className="mt-1 text-[1.75rem] font-semibold tabular-nums text-ink">
              {formatMoney(quote.amountMinor, ticket.currency, locale)}
            </p>
            <p className="mt-1 text-[max(16px,0.9rem)] text-muted">
              {t('cancelDialog.refundPercentNote', { percent: Math.round(quote.bps / 100) })}
            </p>
            {ticket.isLastValidTicket && ticket.activeAddOnsMinor > 0 ? (
              <p className="mt-2 text-[max(16px,0.9rem)] text-ink">
                {t('cancelDialog.addOnsIncluded', {
                  amount: formatMoney(ticket.activeAddOnsMinor, ticket.currency, locale),
                  percent: Math.round(quote.bps / 100),
                })}
              </p>
            ) : null}
          </div>
          <p id={`cancel-release-${ticket.code}`} className="text-[max(16px,0.9rem)] text-muted">{t('cancelDialog.seatReleasedNote')}</p>
          <form action={formAction} onSubmit={guardFormSubmit(isPending)} className="flex flex-wrap gap-3 pt-2">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="ticketCode" value={ticket.code} />
            <input type="hidden" name="expectedAmountMinor" value={String(quote.amountMinor)} />
            <SubmitButton
              pending={isPending}
              pendingLabel={t('cancelDialog.cancelling')}
            >
              {amountChanged
                ? t('cancelDialog.confirmChangedButton', {
                    amount: formatMoney(quote.amountMinor, ticket.currency, locale),
                  })
                : t('cancelDialog.confirmButton', {
                    amount: formatMoney(quote.amountMinor, ticket.currency, locale),
                  })}
            </SubmitButton>
            <Button
              type="button"
              variant="quiet"
              aria-disabled={isPending || undefined}
              onClick={() => {
                if (!isPending) onClose();
              }}
            >
              {t('cancelDialog.keepButton')}
            </Button>
          </form>
        </>
      ) : (
        <div className="pt-2">
          <Button type="button" variant="quiet" onClick={onClose}>
            {t('cancelDialog.keepButton')}
          </Button>
        </div>
      )}
    </div>
  );
}

export function CancelTicketDialog({ ticket, locale, onCancelled }: CancelTicketDialogProps) {
  const t = useTranslations('tickets');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const triggerRef = useRef<HTMLAnchorElement | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const [state, formAction, isPending] = useActionState(cancelTicketAction, INITIAL_CANCEL_STATE);
  const pendingRef = useRef(isPending);
  const amountChanged = state.status === 'amount_changed' && state.updatedQuote !== null;
  const quote: TicketRefundQuote = amountChanged ? state.updatedQuote! : ticket.refundQuote;
  const describedBy = quote.allowed
    ? `cancel-summary-${ticket.code} cancel-refund-${ticket.code} cancel-release-${ticket.code}`
    : `cancel-summary-${ticket.code}`;

  useLayoutEffect(() => {
    pendingRef.current = isPending;
  }, [isPending]);

  const closeDialog = useCallback(() => {
    if (pendingRef.current) return;
    dialogRef.current?.close();
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (state.status === 'success' && state.ticketCode) {
      dialogRef.current?.close();
      onCancelled(state.ticketCode, state.refundMinor ?? 0);
    } else if (state.status === 'amount_changed' || state.status === 'error') {
      alertRef.current?.focus();
    }
  }, [state, onCancelled]);

  if (!quote.allowed && !amountChanged) return null;

  return (
    <>
      <DialogTriggerLink linkRef={triggerRef} href={`/tickets/${encodeURIComponent(ticket.code)}/cancel`} onOpen={() => openDialogAtHeading(dialogRef.current)}>
        {t('cancelButton')}
      </DialogTriggerLink>

      <dialog
        ref={dialogRef}
        aria-labelledby={`cancel-title-${ticket.code}`}
        aria-describedby={describedBy}
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && pendingRef.current) event.preventDefault();
        }}
        className="m-auto w-[min(520px,calc(100vw-32px))] rounded-[8px] border-2 border-ink bg-surface p-0 text-ink backdrop:bg-ink/30"
      >
        <CancelDialogBody
          ticket={ticket}
          locale={locale}
          quote={quote}
          amountChanged={amountChanged}
          state={state}
          isPending={isPending}
          formAction={formAction}
          onClose={closeDialog}
          alertRef={alertRef}
        />
      </dialog>
    </>
  );
}
