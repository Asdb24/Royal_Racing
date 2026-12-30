'use client';

import { useEffect, useRef, useState } from 'react';
import type { Locale } from '@/i18n/routing';
import {
  anchorRenderedDeadline,
  computeRemainingSeconds,
  createClockAnchor,
  formatMmSs,
  isUrgentCountdown,
  nextCountdownMilestone,
  type CountdownMilestone,
} from '@/ui/seats/countdown-clock';
import { browserCountdownHost, startCountdownTicker } from '@/ui/countdown-ticker';
import { formatWaitlistDeadline } from './format-waitlist';
import { formatLabel, getWaitlistLabels } from './labels';

export interface WaitlistCountdownProps {
  expiresAtIso: string;
  serverTimeIso: string;
  venueTimezone: string;
  locale: Locale;
  onExpiredChange?: (expired: boolean) => void;
}

export interface WaitlistClockState {
  seconds: number;
  announcement: string;
}

export function nextWaitlistClockState(
  prev: WaitlistClockState,
  nextSeconds: number,
  nextAnnouncement: string,
): WaitlistClockState {
  if (prev.seconds === nextSeconds && prev.announcement === nextAnnouncement) {
    return prev;
  }
  return { seconds: nextSeconds, announcement: nextAnnouncement };
}

function milestoneMessage(
  milestone: CountdownMilestone,
  labels: ReturnType<typeof getWaitlistLabels>,
): string {
  if (milestone === 'five_min') return labels.offer.announceFiveMin;
  if (milestone === 'two_min') return labels.offer.announceTwoMin;
  return labels.offer.announceExpired;
}

export function WaitlistCountdown({
  expiresAtIso,
  serverTimeIso,
  venueTimezone,
  locale,
  onExpiredChange,
}: WaitlistCountdownProps) {
  const labels = getWaitlistLabels(locale);
  const deadline = formatWaitlistDeadline(expiresAtIso, venueTimezone, locale);
  const lastMilestoneRef = useRef<CountdownMilestone | null>(null);
  const onExpiredRef = useRef(onExpiredChange);
  const initialSeconds = computeRemainingSeconds(
    createClockAnchor(expiresAtIso, serverTimeIso, 0, 0),
    0,
    0,
  );
  const [clock, setClock] = useState<WaitlistClockState>({ seconds: initialSeconds, announcement: '' });

  useEffect(() => {
    onExpiredRef.current = onExpiredChange;
  }, [onExpiredChange]);

  useEffect(() => {
    const anchor = anchorRenderedDeadline(
      expiresAtIso,
      serverTimeIso,
      performance.now(),
      Date.now(),
    );
    const startSecs = computeRemainingSeconds(anchor, performance.now(), Date.now());
    lastMilestoneRef.current = startSecs > 300 ? null : startSecs > 120 ? 'five_min' : startSecs > 0 ? 'two_min' : 'expired';
    let lastExpired = startSecs <= 0;

    return startCountdownTicker(
      () => computeRemainingSeconds(anchor, performance.now(), Date.now()),
      (secs) => {
        const milestone = nextCountdownMilestone(secs, lastMilestoneRef.current);
        if (milestone) lastMilestoneRef.current = milestone;
        setClock((prev) =>
          nextWaitlistClockState(
            prev,
            secs,
            milestone ? milestoneMessage(milestone, labels) : prev.announcement,
          ),
        );
        const nowExpired = secs <= 0;
        if (nowExpired !== lastExpired) {
          lastExpired = nowExpired;
          onExpiredRef.current?.(nowExpired);
        }
      },
      browserCountdownHost(),
    );
  }, [expiresAtIso, serverTimeIso, labels]);

  const isExpired = clock.seconds <= 0;
  const isUrgent = isUrgentCountdown(clock.seconds);

  return (
    <div
      className={`rounded-[6px] border-2 bg-surface p-4 ${
        isExpired || isUrgent ? 'border-finish' : 'border-ink'
      }`}
    >
      <p className="text-[max(16px,0.9rem)] font-medium text-muted">{labels.offer.countdownLabel}</p>
      <p
        aria-live="off"
        data-testid="waitlist-countdown-time"
        className={`mt-1 text-[2rem] font-semibold leading-tight tabular-nums ${
          isExpired || isUrgent ? 'text-finish' : 'text-ink'
        }`}
      >
        {isExpired ? labels.status.expired : formatMmSs(clock.seconds)}
      </p>
      <p className="mt-1 text-[max(16px,0.9rem)] text-muted">
        {isExpired ? labels.resolved.expired : labels.offer.timeLeftLabel}
      </p>
      <p className="mt-1 text-[max(16px,0.9rem)] text-ink tabular-nums">
        {formatLabel(labels.offer.untilVenueTime, { time: deadline.venueTime })}
        {deadline.viewerTime
          ? ` · ${formatLabel(labels.offer.viewerTimeLabel, { time: deadline.viewerTime })}`
          : null}
      </p>
      <p className="mt-2 min-h-[1.5rem] text-[max(16px,0.9rem)] font-semibold text-finish">
        {isUrgent && !isExpired ? labels.offer.urgentWarning : ''}
      </p>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {clock.announcement}
      </div>
    </div>
  );
}
