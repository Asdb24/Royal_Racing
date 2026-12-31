import type { Locale } from '@/i18n/routing';
import { dateInZone, formatShortDate, formatStart } from '@/lib/dates';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import type { CheckInAuthError } from '@/modules/gate';
import type { GateActionState } from './types';

export function formatGateAuthError(
  translate: (key: string, values?: Record<string, string | number>) => string,
  authError: CheckInAuthError,
  retryAfterSeconds?: number | null,
): string {
  if (authError === 'RATE_LIMITED' && typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
    if (seconds < 60) return translate('result.authError.RATE_LIMITED_SECONDS', { seconds });
    return translate('result.authError.RATE_LIMITED_MINUTES', { minutes: Math.ceil(seconds / 60) });
  }
  return translate(`result.authError.${authError}`);
}

export function shouldClearGateCode(
  state: Pick<GateActionState, 'outcome' | 'authError'>,
): boolean {
  if (state.authError !== null || state.outcome === null) return false;
  return (
    state.outcome.status === 'ADMITTED' ||
    state.outcome.status === 'ALREADY_USED' ||
    state.outcome.status === 'WRONG_DAY'
  );
}

function formatTimeHms(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    (parts.find((p) => p.type === type)?.value ?? '00').padStart(2, '0');
  return `${pick('hour')}:${pick('minute')}:${pick('second')}`;
}

export function formatGateTime(
  value: Date | string,
  locale: Locale,
  timeZone: string,
  viewerTimeTemplate: (time: string) => string,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    const localDate = formatShortDate(dateInZone(date, timeZone), locale);
    const localTime = formatTimeHms(date, timeZone);
    const abbr = formatReadableTimeZoneAbbr(date, timeZone, locale);
    const localText = `${localDate} ${localTime} ${abbr}`;
    const start = formatStart(date, timeZone, locale);
    if (start.viewer !== null) {
      const viewerText = formatViewerTimeWithZone(date, locale, start.viewer);
      return `${localText} · ${viewerTimeTemplate(viewerText)}`;
    }
    return localText;
  } catch {
    return date.toISOString();
  }
}

export function createClientScanId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface UnansweredScan {
  code: string;
  scanId: string;
}

/**
 * A scan that got no answer may still have admitted the guest. Scanning the same
 * ticket right after it repeats that scan, so the server gives its answer again
 * instead of "already used". Any other ticket is a new scan.
 */
export function pickScanId(
  rawCode: string,
  freshScanId: string,
  unanswered: UnansweredScan | null,
): string {
  return unanswered !== null && unanswered.code.trim().toUpperCase() === rawCode.trim().toUpperCase()
    ? unanswered.scanId
    : freshScanId;
}

export function isInvalidGateParam(
  rawGateParam: string | string[] | undefined,
  trimmedGateName: string,
): boolean {
  return rawGateParam !== undefined && trimmedGateName.length === 0;
}
