export type CountdownMilestone = 'five_min' | 'two_min' | 'expired';

export interface ClockAnchor {
  initialRemainingMs: number;
  anchorPerfMs: number;
  anchorWallMs: number;
  valid: boolean;
}

type ServerInstant = Date | string | number;

const arrivalByRender = new Map<number, { perfMs: number; wallMs: number }>();

/** Remembers when a server answer first reached this page. */
export function noteRenderArrival(renderedAt: ServerInstant, nowPerfMs: number, nowWallMs: number) {
  const key = toEpochMs(renderedAt);
  const arrival = arrivalByRender.get(key) ?? { perfMs: nowPerfMs, wallMs: nowWallMs };
  arrivalByRender.set(key, arrival);
  return arrival;
}

/**
 * Anchor for a deadline drawn by the server. Back and Forward can bring the same render back,
 * so time counts from its first arrival and not from the latest mount.
 */
export function anchorRenderedDeadline(
  expiresAt: ServerInstant,
  renderedAt: ServerInstant,
  nowPerfMs: number,
  nowWallMs: number,
): ClockAnchor {
  const arrival = noteRenderArrival(renderedAt, nowPerfMs, nowWallMs);
  return createClockAnchor(expiresAt, renderedAt, arrival.perfMs, arrival.wallMs);
}

const FIVE_MIN_SECONDS = 300;
const TWO_MIN_SECONDS = 120;

function toEpochMs(value: ServerInstant): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  return Date.parse(value);
}

export function createClockAnchor(
  expiresAt: ServerInstant,
  serverTime: ServerInstant,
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
