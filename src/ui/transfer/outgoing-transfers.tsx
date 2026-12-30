'use client';

import { useTranslations } from 'next-intl';
import type { EnrichedOutgoingTransferItem } from '@/app/[locale]/tickets/ticket-page-data';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { standNameKey } from '@/lib/stand-names';
import { Reveal } from '@/ui/motion';
import { formatTransferDateTime } from './format-transfer-time';
import { RecallTransferForm } from './recall-transfer-form';

export interface OutgoingTransfersProps {
  items: readonly EnrichedOutgoingTransferItem[];
  locale: Locale;
  onRecalled?: (message: string) => void;
}

function resolveStatusLabel(
  item: EnrichedOutgoingTransferItem,
  t: ReturnType<typeof useTranslations<'transfer'>>,
): string {
  switch (item.effectiveStatus) {
    case 'pending':
      return t('statusPending');
    case 'accepted':
      return t('badgeAcceptedOut');
    case 'returned':
      return t('statusReturned');
    case 'expired':
      return t('statusExpired');
    default:
      return t('statusCancelledBySystem');
  }
}

export function OutgoingTransfers({ items, locale, onRecalled }: OutgoingTransfersProps) {
  const t = useTranslations('transfer');
  const tCourse = useTranslations('common.course');
  if (items.length === 0) return null;

  return (
    <Reveal
      as="section"
      variant="rise"
      aria-labelledby="outgoing-transfers-heading"
      className="space-y-4 border-t border-rule pt-8"
    >
      <h2 id="outgoing-transfers-heading" className="text-[1.5rem] font-semibold text-ink">
        {t('outgoingSection')} ({items.length})
      </h2>

      <ul className="list-none divide-y divide-rule border-y border-rule p-0">
        {items.map((item) => {
          const raceTitle = locale === 'ja' ? (item.raceNameJa ?? item.raceNameEn) : item.raceNameEn;
          const venueTitle = locale === 'ja' ? (item.venueNameJa ?? item.venueNameEn) : item.venueNameEn;
          const standName = tCourse(standNameKey(item.standCode, item.venueDirection));
          const seatText =
            item.standKind === 'reserved' && item.seatLabel
              ? `${standName}, ${item.seatLabel}`
              : standName;
          const isPending = item.effectiveStatus === 'pending';

          return (
            <li key={item.id} className="space-y-3 py-5">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded-[4px] border border-ink bg-surface px-2.5 py-0.5 text-[max(16px,0.9rem)] font-semibold text-ink">
                      {resolveStatusLabel(item, t)}
                    </span>
                    <span className="font-mono text-[max(16px,0.9rem)] text-muted">
                      {item.ticketCodeMasked}
                    </span>
                  </div>
                  <h3 className="text-[1.25rem] font-semibold text-ink">{raceTitle}</h3>
                  <p className="text-base text-muted">
                    {venueTitle} · {formatRaceDate(item.onDate, locale)} · {seatText}
                  </p>
                </div>
              </div>

              {item.recipientDeleted ? (
                <p className="text-base font-medium text-ink">{t('recipientDeletedNote')}</p>
              ) : isPending ? (
                <RecallTransferForm
                  transferId={item.id}
                  toEmailMasked={item.toEmailMasked}
                  expiresAt={item.expiresAt}
                  venueTimezone={item.venueTimezone}
                  locale={locale}
                  redirectTo="/tickets"
                  onRecalled={onRecalled}
                />
              ) : (
                <div className="space-y-1">
                  <p className="text-base font-medium text-ink">
                    {item.effectiveStatus === 'accepted'
                      ? t('sentToOnOrder', { email: item.toEmailMasked })
                      : t('resolvedInfo', {
                          email: item.toEmailMasked,
                          time: formatTransferDateTime(item.resolvedAt ?? item.expiresAt, item.venueTimezone, locale),
                        })}
                  </p>
                  {item.effectiveStatus === 'accepted' ? (
                    <p className="text-[max(16px,0.9rem)] text-muted">{t('noQrSentNote')}</p>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Reveal>
  );
}
