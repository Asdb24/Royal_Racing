import type {
  RaceAlertFlags,
  SubscribeRaceAlertError,
  UpdateRaceAlertError,
} from '@/modules/alerts';

export type AlertActionErrorCode =
  | 'UNAUTHENTICATED'
  | SubscribeRaceAlertError
  | UpdateRaceAlertError
  | 'INVALID_TOKEN';

export interface AlertFormState {
  attemptId: number;
  status: 'idle' | 'saved' | 'removed' | 'already_removed' | 'error';
  errorCode: AlertActionErrorCode | null;
  alertId: number | null;
  flags: RaceAlertFlags;
}

export const INITIAL_ALERT_FORM_STATE: AlertFormState = {
  attemptId: 0,
  status: 'idle',
  errorCode: null,
  alertId: null,
  flags: { notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true },
};
