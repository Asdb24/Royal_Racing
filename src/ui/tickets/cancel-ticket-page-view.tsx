import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { standNameKey } from '@/lib/stand-names';
import { buttonClasses } from '@/ui/button';
import { SubmitButton } from '@/ui/submit-button';

export interface CancelTicketPageViewProps {
  ticket: EnrichedTicketItem;
  locale: Locale;
  amountChanged: boolean;
  errorCode: string | null;
  formAction: (formData: FormData) => Promise<void>;
}

function mapErrorKey(
  code: string | null,
):
  | 'errorAlreadyCancelled'
  | 'errorAlreadyUsed'
  | 'errorTooLate'
  | 'errorRaceDayCancelled'
  | 'errorTicketTransferred'
  | 'errorTransferPending'
  | 'errorTicketOnResale'
  | 'errorLastTicketWithAddOns'
  | 'errorNotFound'
  | 'errorGeneric'
  | null {
  if (!code) return null;
  switch (code) {
    case 'ALREADY_CANCELLED':
      return 'errorAlreadyCancelled';
    case 'ALREADY_USED':
      return 'errorAlreadyUsed';
    case 'TOO_LATE':
      return 'errorTooLate';
    case 'RACE_DAY_CANCELLED':
      return 'errorRaceDayCancelled';
    case 'TICKET_TRANSFERRED':
      return 'errorTicketTransferred';
    case 'TRANSFER_PENDING':
      return 'errorTransferPending';
    case 'TICKET_ON_RESALE':
      return 'errorTicketOnResale';
    case 'LAST_TICKET_WITH_ADD_ONS':
      return 'errorLastTicketWithAddOns';
    case 'NOT_FOUND':
      return 'errorNotFound';
    default:
      return 'errorGeneric';
  }
}

export function CancelTicketPageView({
  ticket,
  locale,
  amountChanged,
  errorCode,
  formAction,
}: CancelTicketPageViewProps) {
  const t = useTranslations('tickets');
  const tCourse = useTranslations('common.course');
  const raceTitle = locale === 'ja' ? (ticket.raceNameJa ?? ticket.raceNameEn) : ticket.raceNameEn;
  const venueTitle = locale === 'ja' ? (ticket.venueNameJa ?? ticket.venueNameEn) : ticket.venueNameEn;
  const standName = tCourse(standNameKey(ticket.standCode, ticket.venueDirection));
  const summaryText =
    ticket.standKind === 'reserved' && ticket.seatLabel
      ? t('cancelDialog.seatSummary', { race: raceTitle, stand: standName, seat: ticket.seatLabel })
      : `${raceTitle}, ${standName}`;
  const quote = ticket.refundQuote;
  const errorKey = mapErrorKey(errorCode);
  const canCancel = ticket.status === 'valid' && quote.allowed;

  return (
    <section className="mx-auto max-w-[640px] space-y-6 rounded-[8px] border border-rule bg-surface p-4 text-base text-ink min-[480px]:p-6 min-[640px]:p-8">
      <header className="space-y-2 border-b border-rule pb-5">
        <h1 tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.25rem)] font-semibold text-ink">
          {t('cancelPage.heading', { code: ticket.code })}
        </h1>
        <p className="text-base text-muted">
          {t('cancelPage.venueDateLine', { venue: venueTitle, date: formatRaceDate(ticket.onDate, locale) })}
        </p>
        <p className="text-base font-medium text-ink">{summaryText}</p>
      </header>

      {amountChanged ? (
        <div role="alert" className="rounded-[6px] border-2 border-finish bg-paper p-4 text-ink">
          <p className="text-base font-semibold text-finish">{t('cancelDialog.amountChangedTitle')}</p>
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

      {errorKey ? (
        <div role="alert" className="rounded-[6px] border-2 border-finish bg-paper p-4 text-base font-medium text-finish">
          {t(`cancelDialog.${errorKey}`)}
        </div>
      ) : null}

      {canCancel ? (
        <div className="space-y-5">
          <div className="rounded-[6px] border border-ink bg-paper p-5">
            <p className="text-base text-muted">{t('cancelDialog.refundAmountLabel')}</p>
            <p className="mt-1 text-[1.9rem] font-semibold tabular-nums text-ink">
              {formatMoney(quote.amountMinor, ticket.currency, locale)}
            </p>
          </div>

          <div className="space-y-2 text-base text-ink">
            <h2 className="text-[1.15rem] font-semibold text-ink">{t('cancelPage.conditionsHeading')}</h2>
            <p className="text-base text-muted">
              {t('cancelDialog.refundPercentNote', { percent: Math.round(quote.bps / 100) })}
            </p>
            {ticket.isLastValidTicket && ticket.activeAddOnsMinor > 0 ? (
              <p className="text-base text-ink">
                {t('cancelDialog.addOnsIncluded', {
                  amount: formatMoney(ticket.activeAddOnsMinor, ticket.currency, locale),
                  percent: Math.round(quote.bps / 100),
                })}
              </p>
            ) : null}
            <p className="text-base text-muted">{t('cancelDialog.seatReleasedNote')}</p>
          </div>

          <form action={formAction} className="flex flex-wrap gap-3 pt-2">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="ticketCode" value={ticket.code} />
            <input type="hidden" name="expectedAmountMinor" value={String(quote.amountMinor)} />
            <SubmitButton
              variant="primary"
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
            <Link href="/tickets" className={`${buttonClasses('quiet')} min-h-[44px]`}>
              {t('cancelPage.backToTickets')}
            </Link>
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-base text-muted">{t('cancelPage.cannotCancelHeading')}</p>
          {!errorKey && !quote.allowed && quote.reason === 'ticket_on_resale' ? (
            <p className="text-base text-ink">{t('cancelDialog.errorTicketOnResale')}</p>
          ) : !errorKey && !quote.allowed && quote.reason === 'last_ticket_with_add_ons' ? (
            <p className="text-base text-ink">{t('cancelDialog.errorLastTicketWithAddOns')}</p>
          ) : null}
          <Link href="/tickets" className={`${buttonClasses('quiet')} min-h-[44px]`}>
            {t('cancelPage.backToTickets')}
          </Link>
        </div>
      )}
    </section>
  );
}
