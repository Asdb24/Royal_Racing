'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import {
  computeRemainingSeconds,
  anchorRenderedDeadline,
  createClockAnchor,
  formatMmSs,
  isUrgentCountdown,
  nextCountdownMilestone,
  type ClockAnchor,
  type CountdownMilestone,
} from './countdown-clock';
import styles from './countdown-rail.module.css';
import { formatLabel, type SeatLabels } from './labels';
import shared from './shared.module.css';

const RAIL_PATH = 'M27 49H69A22 22 0 0 0 69 5H27A22 22 0 0 0 27 49Z';

export interface CountdownRailProps {
  expiresAt: Date | string | number;
  serverTime: Date | string | number;
  totalDurationSeconds?: number;
  extensionsLeft?: number;
  alwaysShowExtend?: boolean;
  hideExtendButton?: boolean;
  extending?: boolean;
  onExtend?: () => void;
  onExpire?: () => void;
  onChooseAgain?: () => void;
  labels: SeatLabels['countdown'];
}

function getAnnouncementText(milestone: CountdownMilestone, labels: SeatLabels['countdown'], holdMinutes: number): string {
  if (milestone === 'five_min') return labels.announceFiveMin;
  if (milestone === 'two_min') return formatLabel(labels.announceTwoMinMinutes, { minutes: holdMinutes });
  return labels.announceExpired;
}

function CountdownActions({
  canExtend,
  extending,
  holdMinutes,
  showChooseAgain,
  onExtend,
  onChooseAgain,
  labels,
}: {
  canExtend: boolean;
  extending: boolean;
  holdMinutes: number;
  showChooseAgain: boolean;
  onExtend?: () => void;
  onChooseAgain?: () => void;
  labels: SeatLabels['countdown'];
}) {
  if (!canExtend && !showChooseAgain) return null;
  return (
    <div className={styles.countdownActions}>
      {canExtend && (
        <button
          type="button"
          disabled={extending}
          aria-busy={extending ? 'true' : undefined}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-transparent px-5 font-medium text-ink hover:bg-mist disabled:opacity-60"
          onClick={onExtend}
        >
          {formatLabel(labels.extendActionMinutes, { minutes: holdMinutes })}
        </button>
      )}
      {showChooseAgain && (
        <button
          type="button"
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-ink px-5 font-medium text-paper hover:bg-turf"
          onClick={onChooseAgain}
        >
          {labels.chooseAgainAction}
        </button>
      )}
    </div>
  );
}

export function CountdownRail({
  expiresAt,
  serverTime,
  totalDurationSeconds = DEFAULT_BOOKING_LIMITS.holdMinutes * 60,
  extensionsLeft = 0,
  alwaysShowExtend = false,
  hideExtendButton = false,
  extending = false,
  onExtend,
  onExpire,
  onChooseAgain,
  labels,
}: CountdownRailProps) {
  const safeTotal = Number.isFinite(totalDurationSeconds) && totalDurationSeconds > 0
    ? totalDurationSeconds
    : DEFAULT_BOOKING_LIMITS.holdMinutes * 60;
  const holdMinutes = Math.max(1, Math.round(safeTotal / 60));
  const expiresKey = expiresAt instanceof Date ? expiresAt.getTime() : String(expiresAt);
  const serverKey = serverTime instanceof Date ? serverTime.getTime() : String(serverTime);
  const pairKey = `${expiresKey}|${serverKey}`;

  const anchorRef = useRef<ClockAnchor | null>(null);
  const lastMilestoneRef = useRef<CountdownMilestone | null>(null);
  const expiredForKeyRef = useRef<string | number | null>(null);
  const onExpireRef = useRef(onExpire);
  const labelsRef = useRef(labels);

  const initialSeconds = computeRemainingSeconds(
    createClockAnchor(expiresKey, serverKey, 0, 0),
    0,
    0,
  );
  const [clockState, setClockState] = useState<{
    key: string;
    seconds: number;
    announcement: string;
  }>({ key: pairKey, seconds: initialSeconds, announcement: '' });

  useEffect(() => {
    onExpireRef.current = onExpire;
    labelsRef.current = labels;
  }, [onExpire, labels]);

  const syncClock = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const secs = computeRemainingSeconds(anchor, performance.now(), Date.now());
    const milestone = nextCountdownMilestone(secs, lastMilestoneRef.current);
    const nextAnnouncement = milestone
      ? getAnnouncementText(milestone, labelsRef.current, holdMinutes)
      : undefined;
    if (milestone) {
      lastMilestoneRef.current = milestone;
    }

    setClockState((prev) => {
      const announcement = nextAnnouncement ?? (prev.key === pairKey ? prev.announcement : '');
      if (prev.key === pairKey && prev.seconds === secs && prev.announcement === announcement) {
        return prev;
      }
      return { key: pairKey, seconds: secs, announcement };
    });

    if (secs === 0 && expiredForKeyRef.current !== expiresKey) {
      expiredForKeyRef.current = expiresKey;
      onExpireRef.current?.();
    }
  }, [expiresKey, holdMinutes, pairKey]);

  useEffect(() => {
    const anchor = anchorRenderedDeadline(expiresKey, serverKey, performance.now(), Date.now());
    anchorRef.current = anchor;
    const startSecs = computeRemainingSeconds(anchor, performance.now(), Date.now());
    if (startSecs > 300) {
      lastMilestoneRef.current = null;
      expiredForKeyRef.current = null;
    } else if (startSecs > 120) {
      lastMilestoneRef.current = 'five_min';
      expiredForKeyRef.current = null;
    } else if (startSecs > 0) {
      // A hold that came back, or a new short one, still has its last minutes to announce.
      if (lastMilestoneRef.current === 'expired') lastMilestoneRef.current = null;
      expiredForKeyRef.current = null;
    }

    const initTimer = window.setTimeout(syncClock, 0);
    const intervalTimer = window.setInterval(syncClock, 1000);
    const onWake = () => syncClock();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);

    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(intervalTimer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [expiresKey, serverKey, syncClock]);

  const remainingSeconds = clockState.key === pairKey ? clockState.seconds : initialSeconds;
  const announcement = clockState.key === pairKey ? clockState.announcement : '';
  const fraction = Math.max(0, Math.min(1, remainingSeconds / safeTotal));
  const isExpired = remainingSeconds <= 0;
  const isUrgent = isUrgentCountdown(remainingSeconds);
  const canExtend = !hideExtendButton && !isExpired && (isUrgent || alwaysShowExtend) && extensionsLeft > 0 && Boolean(onExtend);

  const rootClass = [styles.countdownRoot];
  if (isExpired) rootClass.push(styles.countdownExpired);
  else if (isUrgent) rootClass.push(styles.countdownUrgent);

  return (
    <div role="group" className={rootClass.join(' ')} aria-label={labels.ariaLabel}>
      <div className={styles.countdownRow}>
        <svg viewBox="0 0 96 54" aria-hidden="true" className={styles.countdownSvg}>
          <path className={styles.railBg} d={RAIL_PATH} />
          <path
            className={styles.railFg}
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={1 - fraction}
            d={RAIL_PATH}
          />
        </svg>
        <div>
          <b className={styles.countdownTime} data-testid="countdown-time">
            {formatMmSs(remainingSeconds)}
          </b>
          <span className={styles.countdownSub}>
            {isExpired ? labels.expiredHeading : labels.remainingLabel}
          </span>
        </div>
      </div>

      {isUrgent && !isExpired && <p className={styles.countdownWarning}>{labels.urgentWarning}</p>}
      {isExpired && <p className={styles.countdownWarning}>{labels.expiredBody}</p>}

      <CountdownActions
        canExtend={canExtend}
        extending={extending}
        holdMinutes={holdMinutes}
        showChooseAgain={isExpired && Boolean(onChooseAgain)}
        onExtend={onExtend}
        onChooseAgain={onChooseAgain}
        labels={labels}
      />

      <div role="status" aria-live="polite" aria-atomic="true" className={shared.srOnly}>
        {announcement}
      </div>
    </div>
  );
}
