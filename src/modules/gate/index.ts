export { checkIn } from './check-in';
export { parseScanCode, type ParsedScanCode } from './parse-code';
export { getGateRaceDayStats, listOpenGateRaceDays } from './queries';
export {
  GATE_CHECK_IN_MAX_SCANS,
  GATE_CHECK_IN_WINDOW_MS,
  consumeGateCheckInQuota,
  type GateQuotaResult,
  type GateRateLimitOptions,
} from './rate-limit';
export type {
  CheckInAuthError,
  CheckInInput,
  CheckInInvalidReason,
  CheckInOutcome,
  CheckInResult,
  CheckInStatus,
  CheckInTicketSummary,
  GateDayStats,
  OpenGateRaceDay,
} from './types';
