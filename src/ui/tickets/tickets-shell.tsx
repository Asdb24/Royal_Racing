'use client';

import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_WITHDRAW_RESALE_STATE } from '@/app/[locale]/tickets/resale-action-types';
import { withdrawTicketFormAction } from '@/app/[locale]/tickets/resale-actions';
import type {
  EnrichedOutgoingTransferItem,
  EnrichedTicketItem,
} from '@/app/[locale]/tickets/ticket-page-data';
import { useRouter } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { Button } from '@/ui/button';
import { FormErrorSummary } from '@/ui/form-error';
import { TicketsContent, type TicketFilterValue } from './tickets-shell-content';
import styles from './ticket-pass.module.css';
import './ticket-print.css';

export interface TicketsShellProps {
  tickets: readonly EnrichedTicketItem[];
  outgoingTransfers?: readonly EnrichedOutgoingTransferItem[];
  nowIso: string;
  locale: Locale;
  viewerIsDemo?: boolean;
  viewerEmailVerified?: boolean;
  initialCancelled?: { code: string; refundMinor: number };
  initialTransferBanner?: string;
  initialTransferKey?: string;
}

function resolveInitialBanner(
  tickets: readonly EnrichedTicketItem[],
  initialCancelled: TicketsShellProps['initialCancelled'],
  initialTransferBanner: string | undefined,
  locale: Locale,
  formatSuccess: (values: { code: string; amount: string }) => string,
): string {
  if (initialTransferBanner) return initialTransferBanner;
  if (!initialCancelled) return '';
  const currency = tickets.find((item) => item.code === initialCancelled.code)?.currency ?? 'USD';
  return formatSuccess({
    code: initialCancelled.code,
    amount: formatMoney(initialCancelled.refundMinor, currency, locale),
  });
}

function useOfflineStatus(): boolean {
  const [isOffline, setIsOffline] = useState(false);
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
  return isOffline;
}

export function TicketsShell({
  tickets,
  outgoingTransfers = [],
  nowIso,
  locale,
  viewerIsDemo = false,
  viewerEmailVerified = true,
  initialCancelled,
  initialTransferBanner,
  initialTransferKey,
}: TicketsShellProps) {
  const t = useTranslations('tickets');
  const tResale = useTranslations('resale.sell');
  const router = useRouter();
  const [filter, setFilter] = useState<TicketFilterValue>('all');
  const isOffline = useOfflineStatus();
  const [cancelledNow, setCancelledNow] = useState<Record<string, number>>({});
  const [withdrawState, withdrawAction, isWithdrawing] = useActionState(
    withdrawTicketFormAction,
    INITIAL_WITHDRAW_RESALE_STATE,
  );
  const withdrawSummaryRef = useRef<HTMLDivElement | null>(null);
  const lastWithdrawAttemptRef = useRef(0);
  const [statusBanner, setStatusBanner] = useState<{ message: string; seq: number }>(() => ({
    message: withdrawState.status === 'idle'
      ? resolveInitialBanner(tickets, initialCancelled, initialTransferBanner, locale, (v) =>
          t('cancelDialog.successMessage', v),
        )
      : withdrawState.status === 'success' ? (withdrawState.message ?? '') : '',
    seq: 0,
  }));
  const bannerKey = initialTransferKey ?? initialTransferBanner ?? '';
  const [prevBannerKey, setPrevBannerKey] = useState(bannerKey);
  if (bannerKey && bannerKey !== prevBannerKey) {
    setPrevBannerKey(bannerKey);
    if (initialTransferBanner) {
      setStatusBanner((prev) => ({ message: initialTransferBanner, seq: prev.seq + 1 }));
    }
  }
  const statusBannerRef = useRef<HTMLDivElement | null>(null);

  const [dismissedAttempt, setDismissedAttempt] = useState<number | null>(null);
  const [seenWithdrawAttempt, setSeenWithdrawAttempt] = useState(withdrawState.attemptId);
  if (withdrawState.attemptId !== seenWithdrawAttempt) {
    setSeenWithdrawAttempt(withdrawState.attemptId);
    const message = withdrawState.status === 'success' ? (withdrawState.message ?? '') : '';
    setStatusBanner((prev) => ({ message, seq: prev.seq + 1 }));
  }

  useEffect(() => {
    // A message that came with the page is read in its place; only a new one takes the focus.
    if (statusBanner.seq > 0 && statusBanner.message) statusBannerRef.current?.focus();
  }, [statusBanner]);

  useEffect(() => {
    if (withdrawState.attemptId === lastWithdrawAttemptRef.current) return;
    lastWithdrawAttemptRef.current = withdrawState.attemptId;
    if (withdrawState.status === 'error') {
      withdrawSummaryRef.current?.focus();
    } else if (withdrawState.status === 'success' && withdrawState.message) {
      router.refresh();
    }
  }, [withdrawState, router]);

  const handleCancelled = useCallback(
    (ticketCode: string, refundMinor: number) => {
      setDismissedAttempt(withdrawState.attemptId);
      setCancelledNow((prev) => ({ ...prev, [ticketCode]: refundMinor }));
      const matched = tickets.find((item) => item.code === ticketCode);
      setStatusBanner((prev) => ({
        message: t('cancelDialog.successMessage', {
          code: ticketCode,
          amount: formatMoney(refundMinor, matched?.currency ?? 'USD', locale),
        }),
        seq: prev.seq + 1,
      }));
    },
    [tickets, locale, t, withdrawState.attemptId],
  );

  const handleTransferChanged = useCallback(
    (message: string) => {
      setDismissedAttempt(withdrawState.attemptId);
      setStatusBanner((prev) => ({ message, seq: prev.seq + 1 }));
      router.refresh();
    },
    [router, withdrawState.attemptId],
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
  const heldPendingIds = useMemo(
    () => new Set(effectiveTickets.filter((item) => item.pendingTransfer !== null).map((item) => item.id)),
    [effectiveTickets],
  );
  const visibleOutgoing = useMemo(
    () =>
      outgoingTransfers.filter(
        (item) => !(item.effectiveStatus === 'pending' && heldPendingIds.has(item.ticketId)),
      ),
    [outgoingTransfers, heldPendingIds],
  );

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

      <FormErrorSummary
        title={tResale('errorSummaryTitle')}
        errors={withdrawState.attemptId === dismissedAttempt ? [] : withdrawState.errors}
        summaryRef={withdrawSummaryRef}
      />

      <div
        ref={statusBannerRef} tabIndex={-1} role="status" aria-live="polite"
        className={statusBanner.message ? 'rounded-[6px] border border-ink bg-surface px-4 py-3 text-base font-medium text-ink focus:outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ink' : 'sr-only'}
      >
        {statusBanner.message}
      </div>

      <div
        role="status" aria-live="polite"
        className={isOffline ? 'rounded-[6px] border-2 border-ink bg-surface px-4 py-3 text-base font-medium text-ink' : 'sr-only'}
      >
        {isOffline ? t('offlineNotice') : ''}
      </div>

      <TicketsContent
        effectiveTickets={effectiveTickets}
        visibleOutgoing={visibleOutgoing}
        filter={filter}
        onFilterSelect={setFilter}
        cancelledNow={cancelledNow}
        locale={locale}
        nowMs={Date.parse(nowIso)}
        viewerIsDemo={viewerIsDemo}
        viewerEmailVerified={viewerEmailVerified}
        onCancelled={handleCancelled}
        onTransferChanged={handleTransferChanged}
        withdrawAction={withdrawAction}
        isWithdrawing={isWithdrawing}
      />
    </div>
  );
}
