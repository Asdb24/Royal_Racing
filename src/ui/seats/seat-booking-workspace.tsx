'use client';

import { localizedPath } from '@/i18n/paths';
import { PendingButton } from '@/ui/submit-button';
import { WaitlistStandPanel } from '@/ui/waitlist/waitlist-stand-panel';
import type { RaceDayWaitlistData } from '@/ui/waitlist/types';
import type { FullSeatMessages } from './labels';
import styles from './race-day-booking.module.css';
import { SeatList } from './seat-list';
import { SeatMap } from './seat-map';
import { SeatSummaryPanel } from './seat-summary-panel';
import { StandingPicker } from './standing-picker';
import type {
  SeatFocusTarget,
  SeatItem,
  SeatLocale,
  StandSummary,
  TrackDirection,
  TrackDiscipline,
  TrackSurface,
} from './types';
import { ViewFromSeat } from './view-from-seat';

export function RefreshBar({
  labels,
  offline,
  paused,
  refreshing,
  onTogglePause,
  onRefreshNow,
}: {
  labels: FullSeatMessages['booking'];
  offline: boolean;
  paused: boolean;
  refreshing: boolean;
  onTogglePause: () => void;
  onRefreshNow: () => void;
}) {
  return (
    <div className={styles.refreshBar}>
      <p role="status" aria-live="polite" className="m-0">
        {offline ? labels.offlineNotice : paused ? labels.refreshPaused : labels.refreshLabel}
      </p>
      <div className={styles.refreshActions}>
        <button type="button" aria-pressed={paused} onClick={onTogglePause} className={styles.refreshBtn}>
          {paused ? labels.resumeRefresh : labels.pauseRefresh}
        </button>
        <PendingButton
          variant="unstyled"
          pending={refreshing}
          pendingLabel={labels.refreshing}
          onClick={onRefreshNow}
          className={styles.refreshBtn}
        >
          {labels.refreshNow}
        </PendingButton>
      </div>
    </div>
  );
}

export interface SeatBookingWorkspaceProps {
  raceDayId?: number;
  slug?: string;
  activeStandId?: number;
  signInBasePath?: string;
  activeStand: StandSummary;
  displaySeats: readonly SeatItem[];
  selectedIdSet: ReadonlySet<number | string>;
  selectedSeatItems: readonly SeatItem[];
  activeSeat: SeatFocusTarget | null;
  surface: TrackSurface;
  direction: TrackDirection;
  discipline: TrackDiscipline;
  maxTickets: number;
  holdMinutes?: number;
  locale: SeatLocale;
  labels: FullSeatMessages;
  submitting: boolean;
  errorMsg: string | null;
  statusMsg: string | null;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo?: boolean;
  canWaitlist?: boolean;
  waitlistData?: RaceDayWaitlistData | null;
  verifyHref: string;
  offline: boolean;
  paused: boolean;
  refreshing: boolean;
  onToggleSeat: (seat: SeatItem) => void;
  onActiveSeatChange: (seat: SeatItem) => void;
  onHoldReserved: () => void;
  onHoldStanding: (count: number) => void;
  onTogglePause: () => void;
  onRefreshNow: () => void;
  standingHeld: number;
  standingCount: number;
  onStandingCountChange: (count: number) => void;
  reservedCheckoutHref: string | null;
  standingCheckoutHref: string | null;
}

export function SeatBookingWorkspace(props: SeatBookingWorkspaceProps) {
  const { activeStand, labels } = props;
  const viewProps = {
    stand: activeStand.code,
    seat: props.activeSeat,
    surface: props.surface,
    direction: props.direction,
    discipline: props.discipline,
    standName: activeStand.name,
    covered: activeStand.covered,
    labels: labels.view,
  };

  const activeWaitlistEntry = props.waitlistData?.activeByStandCode[activeStand.code] ?? null;
  const matchingCheckout = activeStand.kind === 'general' ? props.standingCheckoutHref : props.reservedCheckoutHref;
  const isStandWaitlistMode = Boolean(
    props.canWaitlist &&
      props.waitlistData &&
      props.raceDayId &&
      props.slug &&
      props.activeStandId &&
      !matchingCheckout &&
      (activeStand.freeCount === 0 || activeStand.hasWaitlist === true || activeWaitlistEntry !== null),
  );
  const waitlistPanel = isStandWaitlistMode ? (
    <WaitlistStandPanel
      key={props.activeStandId}
      raceDayId={props.raceDayId!}
      standId={props.activeStandId!}
      standCode={activeStand.code}
      standKind={activeStand.kind}
      standName={activeStand.name}
      slug={props.slug!}
      locale={props.locale}
      maxTickets={props.maxTickets}
      hasFreeSeats={activeStand.freeCount > 0}
      waitlistOfferMinutes={props.waitlistData!.waitlistOfferMinutes}
      serverTimeIso={props.waitlistData!.serverTimeIso}
      viewerState={props.viewerState}
      viewerIsDemo={props.viewerIsDemo === true}
      signInBasePath={props.signInBasePath ?? localizedPath(props.locale, `/race-days/${props.slug}`)}
      verifyHref={props.verifyHref}
      viewerEntry={activeWaitlistEntry}
    />
  ) : null;

  return (
    <div className={styles.workspace} id="seat-selection">
      <div className={styles.mainCol}>
        <div className="min-[960px]:hidden">
          <div className={styles.viewSlot}>
            <ViewFromSeat {...viewProps} compact />
          </div>
        </div>

        {activeStand.kind === 'general' ? (
          <StandingPicker
            standName={activeStand.name}
            priceMinor={activeStand.priceMinor}
            currency={activeStand.currency}
            freeCount={activeStand.freeCount + props.standingHeld}
            maxTickets={props.maxTickets}
            locale={props.locale}
            labels={labels.booking}
            submitting={props.submitting}
            errorMessage={props.errorMsg}
            statusMessage={props.statusMsg}
            viewerState={props.viewerState}
            verifyHref={props.verifyHref}
            onHold={props.onHoldStanding}
            count={props.standingCount}
            onCountChange={props.onStandingCountChange}
            checkoutHref={props.standingCheckoutHref}
            checkoutLabel={labels.holdBar.checkoutAction}
            waitlistSlot={waitlistPanel}
          />
        ) : (
          <>
            <SeatMap
              seats={props.displaySeats}
              selectedIds={props.selectedIdSet}
              standName={activeStand.name}
              priceMinor={activeStand.priceMinor}
              currency={activeStand.currency}
              locale={props.locale}
              surface={props.surface}
              labels={labels}
              maxSeats={props.maxTickets}
              activeSeat={props.activeSeat}
              onToggleSeat={props.onToggleSeat}
              onActiveSeatChange={props.onActiveSeatChange}
              trackShape={props.direction === 'straight' ? 'straight' : 'oval'}
            />
            <SeatList
              seats={props.displaySeats}
              selectedIds={props.selectedIdSet}
              standName={activeStand.name}
              priceMinor={activeStand.priceMinor}
              currency={activeStand.currency}
              locale={props.locale}
              labels={labels}
              maxSeats={props.maxTickets}
              activeSeat={props.activeSeat}
              onToggleSeat={props.onToggleSeat}
              onActiveSeatChange={props.onActiveSeatChange}
            />
          </>
        )}

        <RefreshBar
          labels={labels.booking}
          offline={props.offline}
          paused={props.paused}
          refreshing={props.refreshing}
          onTogglePause={props.onTogglePause}
          onRefreshNow={props.onRefreshNow}
        />
      </div>

      <aside
        className={
          isStandWaitlistMode && activeStand.kind === 'reserved'
            ? `${styles.sideCol} max-[959px]:order-first`
            : styles.sideCol
        }
      >
        <div className="hidden min-[960px]:block">
          <ViewFromSeat {...viewProps} />
        </div>
        {activeStand.kind === 'reserved' ? (
          waitlistPanel ?? (
            <SeatSummaryPanel
              selectedSeats={props.selectedSeatItems}
              priceMinor={activeStand.priceMinor}
              currency={activeStand.currency}
              maxSeats={props.maxTickets}
              holdMinutes={props.holdMinutes}
              locale={props.locale}
              labels={labels.booking}
              submitting={props.submitting}
              errorMessage={props.errorMsg}
              statusMessage={props.statusMsg}
              viewerState={props.viewerState}
              verifyHref={props.verifyHref}
              onRemoveSeat={props.onToggleSeat}
              onHold={props.onHoldReserved}
              checkoutHref={props.reservedCheckoutHref}
              checkoutLabel={labels.holdBar.checkoutAction}
            />
          )
        ) : null}
      </aside>
    </div>
  );
}
