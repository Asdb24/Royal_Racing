export type CountdownMilestone = 'five_min' | 'two_min' | 'expired';

/** Every `nowMs` here is `pageTimeMs()`, never the visitor's clock. */
export interface ClockAnchor {
  initialRemainingMs: number;
  anchorMs: number;
  valid: boolean;
}

type ServerInstant = Date | string | number;

const MAX_ARRIVALS = 500;
const arrivalByRender = new Map<number, number>();

/** Remembers when a server answer first reached this page. */
export function noteRenderArrival(renderedAt: ServerInstant, nowMs: number): number {
  const key = toEpochMs(renderedAt);
  const known = arrivalByRender.get(key);
  if (known !== undefined) return known;
  if (arrivalByRender.size >= MAX_ARRIVALS) {
    const [oldest] = arrivalByRender.keys();
    if (oldest !== undefined) arrivalByRender.delete(oldest);
  }
  arrivalByRender.set(key, nowMs);
  return nowMs;
}

/**
 * Anchor for a deadline drawn by the server. Back and Forward can bring the same render back,
 * so time counts from its first arrival and not from the latest mount.
 */
export function anchorRenderedDeadline(
  expiresAt: ServerInstant,
  renderedAt: ServerInstant,
  nowMs: number,
): ClockAnchor {
  return createClockAnchor(expiresAt, renderedAt, noteRenderArrival(renderedAt, nowMs));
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
  nowMs: number,
): ClockAnchor {
  const remainingMs = toEpochMs(expiresAt) - toEpochMs(serverTime);
  const valid = Number.isFinite(remainingMs);
  return { initialRemainingMs: valid ? Math.max(0, remainingMs) : 0, anchorMs: nowMs, valid };
}

export function computeRemainingSeconds(anchor: ClockAnchor, nowMs: number): number {
  if (!anchor.valid) return 0;
  const elapsedMs = Number.isFinite(nowMs) ? Math.max(0, nowMs - anchor.anchorMs) : 0;
  return Math.max(0, Math.ceil((anchor.initialRemainingMs - elapsedMs) / 1000));
}

/** What the server saw left, for the first draw. */
export function secondsLeftAtRender(expiresAt: ServerInstant, serverTime: ServerInstant): number {
  return computeRemainingSeconds(createClockAnchor(expiresAt, serverTime, 0), 0);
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
