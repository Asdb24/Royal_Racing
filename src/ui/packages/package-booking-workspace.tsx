'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_PACKAGE_HOLD_STATE } from '@/app/[locale]/packages/action-types';
import { holdPackageSeatsFormAction } from '@/app/[locale]/packages/form-actions';
import type { Locale } from '@/i18n/routing';
import type { TrackDirection } from '@/lib/stand-names';
import type { PackageDetail, PackageReservedStandCode, PackageSeatState } from '@/modules/packages';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, PendingButton } from '@/ui/submit-button';
import { isBundleOnSale } from './package-format';
import { PackageErrorAlert } from './package-error-alert';
import { PackageSeatGrid } from './package-seat-grid';
import { PackageSummaryPanel } from './package-summary-panel';

export function pruneUnavailableSeatIds(
  selectedIds: ReadonlySet<number>,
  freshSeats: readonly PackageSeatState[],
): Set<number> {
  const available = new Set(
    freshSeats
      .filter((s) => s.state === 'free' || s.state === 'held_by_you')
      .map((s) => s.seatId),
  );
  const next = new Set<number>();
  for (const id of selectedIds) {
    if (available.has(id)) next.add(id);
  }
  return next;
}

export interface PackageBookingWorkspaceProps {
  detail: PackageDetail;
  standCode: PackageReservedStandCode;
  initialSeats: readonly PackageSeatState[];
  direction: TrackDirection;
  holdMinutes: number;
  viewerState: 'guest' | 'unverified' | 'verified';
  demoMismatch: boolean;
  locale: Locale;
}

export function PackageBookingWorkspace({
  detail,
  standCode,
  initialSeats,
  direction,
  holdMinutes,
  viewerState,
  demoMismatch,
  locale,
}: PackageBookingWorkspaceProps) {
  const t = useTranslations('packages');
  const [seats, setSeats] = useState<readonly PackageSeatState[]>(initialSeats);
  const [selection, setSelection] = useState<{ attemptId: number; ids: ReadonlySet<number> }>(() => ({
    attemptId: 0,
    ids: new Set(),
  }));
  const [refreshMsg, setRefreshMsg] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [state, formAction, isPending] = useActionState(
    holdPackageSeatsFormAction,
    INITIAL_PACKAGE_HOLD_STATE,
  );
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const activeStand = detail.stands.find((s) => s.code === standCode) ?? null;
  const disableSelection = !isBundleOnSale(detail) || demoMismatch;
  const selectedIds: ReadonlySet<number> =
    state.status === 'error' && selection.attemptId !== state.attemptId
      ? new Set(state.selectedSeatIds)
      : selection.ids;

  useEffect(() => {
    if (state.status !== 'error') return;
    summaryRef.current?.scrollIntoView({ block: 'nearest' });
    summaryRef.current?.focus();
  }, [state]);

  async function refreshSeats() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshMsg('');
    try {
      const url = `/api/packages/${encodeURIComponent(detail.slug)}/availability?stand=${encodeURIComponent(standCode)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('refresh failed');
      const data = (await res.json()) as { seats?: PackageSeatState[] };
      if (!Array.isArray(data.seats)) return;
      const freshSeats = data.seats;
      setSeats(freshSeats);
      setSelection((prev) => ({
        attemptId: state.attemptId,
        ids: pruneUnavailableSeatIds(
          state.status === 'error' && prev.attemptId !== state.attemptId ? new Set(state.selectedSeatIds) : prev.ids,
          freshSeats,
        ),
      }));
      setRefreshMsg(t('refreshDone'));
    } catch {
      setRefreshMsg(t('refreshError'));
    } finally {
      setRefreshing(false);
    }
  }

  function handleToggleSeat(seatId: number) {
    setSelection((prev) => {
      const base =
        state.status === 'error' && prev.attemptId !== state.attemptId
          ? state.selectedSeatIds
          : prev.ids;
      const next = new Set(base);
      if (next.has(seatId)) next.delete(seatId);
      else next.add(seatId);
      return { attemptId: state.attemptId, ids: next };
    });
  }

  return (
    <section aria-labelledby="bundle-seats-heading" className="mt-8 border-t border-rule pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 id="bundle-seats-heading" className="text-[1.4rem] font-semibold text-ink">
            {t('seatMapHeading')}
          </h2>
          <p className="max-w-[65ch] text-base text-muted">{t('seatMapIntro')}</p>
        </div>
        <PendingButton
          variant="quiet"
          pending={refreshing}
          pendingLabel={t('refreshingAvailability')}
          onClick={refreshSeats}
        >
          {t('refreshAvailability')}
        </PendingButton>
      </div>

      <p role="status" aria-live="polite" className={refreshMsg ? 'mt-3 text-base text-ink' : 'sr-only'}>
        {refreshMsg}
      </p>

      <form
        action={formAction}
        noValidate
        onSubmit={guardFormSubmit(isPending)}
        className="mt-6 grid grid-cols-1 gap-8 min-[1024px]:grid-cols-[minmax(0,1fr)_320px]"
      >
        <KeepEarlyInput />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="packageId" value={String(detail.id)} />
        <input type="hidden" name="slug" value={detail.slug} />
        <input type="hidden" name="stand" value={standCode} />

        <div className="space-y-6">
          <div className="min-[1024px]:hidden">
            <a
              href="#bundle-summary-heading"
              className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline underline-offset-4 hover:text-turf"
            >
              {t('summaryJumpLink', { count: selectedIds.size })}
            </a>
          </div>
          <PackageErrorAlert
            state={state}
            detail={detail}
            standCode={activeStand?.code ?? standCode}
            seats={seats}
            direction={direction}
            locale={locale}
            summaryRef={summaryRef}
          />
          <PackageSeatGrid
            seats={seats}
            selectedIds={selectedIds}
            days={detail.days}
            locale={locale}
            disabled={disableSelection}
            onToggleSeat={handleToggleSeat}
          />
        </div>

        <PackageSummaryPanel
          detail={detail}
          activeStand={activeStand}
          selectedCount={selectedIds.size}
          holdMinutes={holdMinutes}
          viewerState={viewerState}
          demoMismatch={demoMismatch}
          isPending={isPending}
          locale={locale}
        />
      </form>
    </section>
  );
}
