export type CountdownMilestone = 'five_min' | 'two_min' | 'expired';

export interface ClockAnchor {
  initialRemainingMs: number;
  anchorPerfMs: number;
  anchorWallMs: number;
  valid: boolean;
}

const arrivalByRender = new Map<string, { perfMs: number; wallMs: number }>();

/**
 * Anchor for a deadline drawn by the server. Back and Forward can bring the same render back,
 * so time counts from its first arrival and not from the latest mount.
 */
export function anchorRenderedDeadline(
  expiresAt: string,
  renderedAt: string,
  nowPerfMs: number,
  nowWallMs: number,
): ClockAnchor {
  const arrival = arrivalByRender.get(renderedAt) ?? { perfMs: nowPerfMs, wallMs: nowWallMs };
  arrivalByRender.set(renderedAt, arrival);
  return createClockAnchor(expiresAt, renderedAt, arrival.perfMs, arrival.wallMs);
}

const FIVE_MIN_SECONDS = 300;
const TWO_MIN_SECONDS = 120;

function toEpochMs(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  return Date.parse(value);
}

export function createClockAnchor(
  expiresAt: Date | string | number,
  serverTime: Date | string | number,
  nowPerfMs: number,
  nowWallMs: number,
): ClockAnchor {
  const expiresMs = toEpochMs(expiresAt);
  const serverMs = toEpochMs(serverTime);
  if (!Number.isFinite(expiresMs) || !Number.isFinite(serverMs)) {
    return {
      initialRemainingMs: 0,
      anchorPerfMs: nowPerfMs,
      anchorWallMs: nowWallMs,
      valid: false,
    };
  }
  return {
    initialRemainingMs: Math.max(0, expiresMs - serverMs),
    anchorPerfMs: nowPerfMs,
    anchorWallMs: nowWallMs,
    valid: true,
  };
}

export function computeRemainingSeconds(
  anchor: ClockAnchor,
  nowPerfMs: number,
  nowWallMs: number,
): number {
  if (!anchor.valid) return 0;
  const monotonicElapsed = Number.isFinite(nowPerfMs) ? nowPerfMs - anchor.anchorPerfMs : 0;
  const wallElapsed = Number.isFinite(nowWallMs) ? nowWallMs - anchor.anchorWallMs : 0;
  const elapsedMs = Math.max(0, monotonicElapsed, wallElapsed);
  const remainingMs = anchor.initialRemainingMs - elapsedMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / 1000);
}

export function isUrgentCountdown(remainingSeconds: number): boolean {
  return Number.isFinite(remainingSeconds) && remainingSeconds > 0 && remainingSeconds <= TWO_MIN_SECONDS;
}

export function nextCountdownMilestone(
  remainingSeconds: number,
  lastAnnounced: CountdownMilestone | null,
): CountdownMilestone | null {
  if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
    return lastAnnounced === 'expired' ? null : 'expired';
  }
  if (remainingSeconds <= TWO_MIN_SECONDS) {
    if (lastAnnounced === 'two_min' || lastAnnounced === 'expired') return null;
    return 'two_min';
  }
  if (remainingSeconds <= FIVE_MIN_SECONDS) {
    if (lastAnnounced !== null) return null;
    return 'five_min';
  }
  return null;
}

export function formatMmSs(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
