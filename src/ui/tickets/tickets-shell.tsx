'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { Button, buttonClasses } from '@/ui/button';
import { groupTickets, type TicketGroupKey } from './classify-tickets';
import { TicketPass } from './ticket-pass';
import styles from './ticket-pass.module.css';
import './ticket-print.css';

export interface TicketsShellProps {
  tickets: readonly EnrichedTicketItem[];
  nowIso: string;
  locale: Locale;
  initialCancelled?: { code: string; refundMinor: number };
}

type FilterValue = 'all' | TicketGroupKey;

function TicketFilterBar({
  filter,
  counts,
  onSelect,
}: {
  filter: FilterValue;
  counts: { all: number; upcoming: number; past: number; cancelled: number };
  onSelect: (next: FilterValue) => void;
}) {
  const t = useTranslations('tickets');
  const entries: ReadonlyArray<readonly [FilterValue, number]> = [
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
              active
                ? 'border-ink bg-ink text-paper'
                : 'border-field bg-surface text-ink hover:bg-mist'
            }`}
          >
            {t(`tabs.${key}`, { count })}
          </button>
        );
      })}
    </div>
  );
}

function resolveInitialBanner(
  tickets: readonly EnrichedTicketItem[],
  initialCancelled: TicketsShellProps['initialCancelled'],
  locale: Locale,
  formatSuccess: (values: { code: string; amount: string }) => string,
): string {
  if (!initialCancelled) return '';
  const currency = tickets.find((item) => item.code === initialCancelled.code)?.currency ?? 'USD';
  return formatSuccess({
    code: initialCancelled.code,
    amount: formatMoney(initialCancelled.refundMinor, currency, locale),
  });
}

export function TicketsShell({ tickets, nowIso, locale, initialCancelled }: TicketsShellProps) {
  const t = useTranslations('tickets');
  const [filter, setFilter] = useState<FilterValue>('all');
  const [isOffline, setIsOffline] = useState(false);
  const [cancelledNow, setCancelledNow] = useState<Record<string, number>>({});
  const [statusBanner, setStatusBanner] = useState(() =>
    resolveInitialBanner(tickets, initialCancelled, locale, (v) => t('cancelDialog.successMessage', v)),
  );
  const statusBannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => setIsOffline(!navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  useEffect(() => {
    if (statusBanner) {
      statusBannerRef.current?.focus();
    }
  }, [statusBanner]);

  const handleCancelled = useCallback(
    (ticketCode: string, refundMinor: number) => {
      setCancelledNow((prev) => ({ ...prev, [ticketCode]: refundMinor }));
      const matched = tickets.find((item) => item.code === ticketCode);
      setStatusBanner(
        t('cancelDialog.successMessage', {
          code: ticketCode,
          amount: formatMoney(refundMinor, matched?.currency ?? 'USD', locale),
        }),
      );
    },
    [tickets, locale, t],
  );

  const effectiveTickets = useMemo(
    () =>
      tickets.map((item) =>
        item.code in cancelledNow
          ? { ...item, status: 'cancelled' as const, qrDataUrl: null }
          : item,
      ),
    [tickets, cancelledNow],
  );
  const grouped = useMemo(() => groupTickets(effectiveTickets, new Date(nowIso)), [effectiveTickets, nowIso]);
  const sections: Array<{ key: TicketGroupKey; items: EnrichedTicketItem[] }> = [
    { key: 'upcoming', items: grouped.upcoming },
    { key: 'past', items: grouped.past },
    { key: 'cancelled', items: grouped.cancelled },
  ];
  const visibleSections = filter === 'all' ? sections : sections.filter((s) => s.key === filter);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-6">
        <div className="min-w-0">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('heading')}</h1>
          <p className="mt-2 max-w-[65ch] text-base text-muted">{t('intro')}</p>
        </div>
        {tickets.length > 0 ? (
          <Button type="button" variant="quiet" className={styles.noPrint} onClick={() => window.print()}>
            {t('printButton')}
          </Button>
        ) : null}
      </header>

      <div
        ref={statusBannerRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className={statusBanner ? 'rounded-[6px] border border-ink bg-surface px-4 py-3 text-base font-medium text-ink focus:outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ink' : 'sr-only'}
      >
        {statusBanner}
      </div>

      <div
        role="status"
        aria-live="polite"
        className={isOffline ? 'rounded-[6px] border-2 border-ink bg-surface px-4 py-3 text-base font-medium text-ink' : 'sr-only'}
      >
        {isOffline ? t('offlineNotice') : ''}
      </div>

      {tickets.length === 0 ? (
        <section className="rounded-[8px] border border-rule bg-surface p-8">
          <h2 className="text-[1.4rem] font-semibold text-ink">{t('emptyTitle')}</h2>
          <p className="mt-2 max-w-[60ch] text-base text-muted">{t('emptyBody')}</p>
          <div className="mt-6">
            <Link href="/season" className={buttonClasses('primary')}>{t('emptyBrowse')}</Link>
          </div>
        </section>
      ) : (
        <>
          <TicketFilterBar
            filter={filter}
            counts={{
              all: effectiveTickets.length,
              upcoming: grouped.upcoming.length,
              past: grouped.past.length,
              cancelled: grouped.cancelled.length,
            }}
            onSelect={setFilter}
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
                        onCancelled={handleCancelled}
                      />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
