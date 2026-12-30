'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type {
  EnrichedOutgoingTransferItem,
  EnrichedTicketItem,
} from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { OutgoingTransfers } from '@/ui/transfer/outgoing-transfers';
import { groupTickets, type TicketGroupKey } from './classify-tickets';
import { TicketPass } from './ticket-pass';
import styles from './ticket-pass.module.css';

export type TicketFilterValue = 'all' | TicketGroupKey;

export function TicketFilterBar({
  filter,
  counts,
  onSelect,
}: {
  filter: TicketFilterValue;
  counts: { all: number; upcoming: number; past: number; cancelled: number };
  onSelect: (next: TicketFilterValue) => void;
}) {
  const t = useTranslations('tickets');
  const entries: ReadonlyArray<readonly [TicketFilterValue, number]> = [
    ['all', counts.all],
    ['upcoming', counts.upcoming],
    ['past', counts.past],
    ['cancelled', counts.cancelled],
  ];
  return (
    <div role="group" aria-label={t('filterLabel')} className={`flex flex-wrap gap-2 ${styles.noPrint}`}>
      {entries.map(([key, count]) => {
        const active = filter === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(key)}
            className={`min-h-[44px] rounded-[6px] border px-4 text-base font-medium ${
              active ? 'border-ink bg-ink text-paper' : 'border-field bg-surface text-ink hover:bg-mist'
            }`}
          >
            {t(`tabs.${key}`, { count })}
          </button>
        );
      })}
    </div>
  );
}

export function TicketsContent({
  effectiveTickets,
  visibleOutgoing,
  filter,
  onFilterSelect,
  cancelledNow,
  locale,
  nowMs,
  viewerIsDemo,
  viewerEmailVerified,
  onCancelled,
  onTransferChanged,
  withdrawAction,
  isWithdrawing,
}: {
  effectiveTickets: readonly EnrichedTicketItem[];
  visibleOutgoing: readonly EnrichedOutgoingTransferItem[];
  filter: TicketFilterValue;
  onFilterSelect: (next: TicketFilterValue) => void;
  cancelledNow: Record<string, number>;
  locale: Locale;
  nowMs: number;
  viewerIsDemo: boolean;
  viewerEmailVerified: boolean;
  onCancelled: (ticketCode: string, refundMinor: number) => void;
  onTransferChanged: (message: string) => void;
  withdrawAction: (formData: FormData) => void;
  isWithdrawing: boolean;
}) {
  const t = useTranslations('tickets');
  const grouped = useMemo(() => groupTickets(effectiveTickets, new Date(nowMs)), [effectiveTickets, nowMs]);
  const sections: Array<{ key: TicketGroupKey; items: EnrichedTicketItem[] }> = [
    { key: 'upcoming', items: grouped.upcoming },
    { key: 'past', items: grouped.past },
    { key: 'cancelled', items: grouped.cancelled },
  ];
  const visibleSections = filter === 'all' ? sections : sections.filter((s) => s.key === filter);

  if (effectiveTickets.length === 0 && visibleOutgoing.length === 0) {
    return (
      <section className="rounded-[8px] border border-rule bg-surface p-8">
        <h2 className="text-[1.4rem] font-semibold text-ink">{t('emptyTitle')}</h2>
        <p className="mt-2 max-w-[60ch] text-base text-muted">{t('emptyBody')}</p>
        <div className="mt-6">
          <Link href="/season" className={buttonClasses('primary')}>{t('emptyBrowse')}</Link>
        </div>
      </section>
    );
  }

  return (
    <>
      {effectiveTickets.length > 0 ? (
        <>
          <TicketFilterBar
            filter={filter}
            counts={{
              all: effectiveTickets.length,
              upcoming: grouped.upcoming.length,
              past: grouped.past.length,
              cancelled: grouped.cancelled.length,
            }}
            onSelect={onFilterSelect}
          />
          <div className="space-y-10">
            {visibleSections.map((section) => (
              <section
                key={section.key}
                aria-labelledby={`tickets-section-${section.key}`}
                className={`space-y-4 ${section.items.length === 0 ? styles.noPrint : ''}`}
              >
                <h2 id={`tickets-section-${section.key}`} className="text-[1.5rem] font-semibold text-ink">
                  {t(`sections.${section.key}`)} ({section.items.length})
                </h2>
                {section.items.length === 0 ? (
                  <p className="text-base text-muted">{t('sectionEmpty')}</p>
                ) : (
                  <div className="space-y-5">
                    {section.items.map((ticket) => (
                      <TicketPass
                        key={ticket.code}
                        ticket={ticket}
                        locale={locale}
                        justCancelled={ticket.code in cancelledNow}
                        onCancelled={onCancelled}
                        viewerIsDemo={viewerIsDemo}
                        viewerEmailVerified={viewerEmailVerified}
                        nowMs={nowMs}
                        onTransferChanged={onTransferChanged}
                        withdrawAction={withdrawAction}
                        isWithdrawing={isWithdrawing}
                      />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        </>
      ) : null}
      {visibleOutgoing.length > 0 ? (
        <div className={styles.noPrint}>
          <OutgoingTransfers items={visibleOutgoing} locale={locale} onRecalled={onTransferChanged} />
        </div>
      ) : null}
    </>
  );
}
