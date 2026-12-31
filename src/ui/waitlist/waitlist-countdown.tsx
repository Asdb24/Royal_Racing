'use client';

import { useEffect, useRef, useState } from 'react';
import type { Locale } from '@/i18n/routing';
import {
  anchorRenderedDeadline,
  computeRemainingSeconds,
  formatMmSs,
  isUrgentCountdown,
  nextCountdownMilestone,
  secondsLeftAtRender,
  type CountdownMilestone,
} from '@/ui/seats/countdown-clock';
import { browserCountdownHost, startCountdownTicker } from '@/ui/countdown-ticker';
import { pageTimeMs } from '@/ui/page-time';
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
  const [clock, setClock] = useState<WaitlistClockState>(() => ({
    seconds: secondsLeftAtRender(expiresAtIso, serverTimeIso),
    announcement: '',
  }));

  useEffect(() => {
    onExpiredRef.current = onExpiredChange;
  }, [onExpiredChange]);

  useEffect(() => {
    const anchor = anchorRenderedDeadline(expiresAtIso, serverTimeIso, pageTimeMs());
    const startSecs = computeRemainingSeconds(anchor, pageTimeMs());
    // Time can run out between the server's drawing and this moment, and nobody has been told about that yet.
    let lastExpired = secondsLeftAtRender(expiresAtIso, serverTimeIso) <= 0;
    if (lastExpired) lastMilestoneRef.current = 'expired';
    else if (startSecs > 300 || startSecs <= 0) lastMilestoneRef.current = null;
    else lastMilestoneRef.current = startSecs > 120 ? 'five_min' : 'two_min';

    return startCountdownTicker(
      () => computeRemainingSeconds(anchor, pageTimeMs()),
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
        className={`mt-1 font-semibold leading-tight tabular-nums ${isExpired ? 'text-[1.5rem]' : 'text-[2rem]'} ${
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
