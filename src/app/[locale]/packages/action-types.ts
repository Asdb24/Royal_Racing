import type { HoldPackageError } from '@/modules/booking';

export type PackageHoldErrorCode = HoldPackageError['code'] | 'UNAUTHENTICATED';

export interface PackageHoldFormState {
  attemptId: number;
  status: 'idle' | 'error';
  errorCode: PackageHoldErrorCode | null;
  selectedSeatIds: number[];
  waitlistStandIds: number[];
  conflicts: Array<{ raceDayId: number; seatIds: number[] }>;
  limitError: { raceDayId: number; limit: number; have: number } | null;
  errorRaceDayId: number | null;
}

export const INITIAL_PACKAGE_HOLD_STATE: PackageHoldFormState = {
  attemptId: 0,
  status: 'idle',
  errorCode: null,
  selectedSeatIds: [],
  waitlistStandIds: [],
  conflicts: [],
  limitError: null,
  errorRaceDayId: null,
};
