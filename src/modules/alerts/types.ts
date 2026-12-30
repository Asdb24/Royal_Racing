export type RaceAlertEvent = 'on_sale' | 'date_confirmed' | 'time_changed';

export interface RaceAlertFlags {
  notifyOnSale: boolean;
  notifyDateConfirmed: boolean;
  notifyTimeChanged: boolean;
}

export interface RaceAlertChangeInfo {
  oldDateStatus?: 'tentative' | 'confirmed';
  newDateStatus?: 'tentative' | 'confirmed';
  oldFirstRaceAt?: string;
  newFirstRaceAt?: string;
}

export type RaceAlertTarget =
  | { kind: 'race_day'; raceDayId: number }
  | { kind: 'race_series'; raceSeriesId: number };

export interface RaceAlertRow {
  id: number;
  userId: string;
  raceDayId: number | null;
  raceSeriesId: number | null;
  notifyOnSale: boolean;
  notifyDateConfirmed: boolean;
  notifyTimeChanged: boolean;
  createdAt: Date;
}

export interface RaceAlertView extends RaceAlertRow {
  targetKind: 'race_day' | 'race_series';
  raceDaySlug: string | null;
  onDate: string | null;
  venueNameEn: string | null;
  venueNameJa: string | null;
  seriesNameEn: string | null;
  seriesNameJa: string | null;
}

export interface SubscribeRaceAlertInput {
  userId: string;
  target: RaceAlertTarget;
  flags: RaceAlertFlags;
}

export type SubscribeRaceAlertError =
  | 'EMAIL_NOT_VERIFIED'
  | 'TARGET_NOT_FOUND'
  | 'NO_FLAGS_ENABLED'
  | 'ALERT_LIMIT_EXCEEDED';

export interface UpdateRaceAlertInput {
  userId: string;
  alertId: number;
  flags: RaceAlertFlags;
}

export type UpdateRaceAlertError =
  | 'EMAIL_NOT_VERIFIED'
  | 'NOT_FOUND'
  | 'NO_FLAGS_ENABLED';

export interface UnsubscribePreview {
  status: 'active' | 'already_removed';
  alertId: number;
  targetKind: 'race_day' | 'race_series' | null;
  onDate: string | null;
  venueNameEn: string | null;
  venueNameJa: string | null;
  seriesNameEn: string | null;
  seriesNameJa: string | null;
}

export interface EnqueueRaceAlertFanoutInput {
  event: RaceAlertEvent;
  raceDayId: number;
  version: number;
  changes?: RaceAlertChangeInfo;
  dedupeSuffix?: string;
  actorIsDemo?: boolean;
}

export interface DispatchRaceAlertsResult {
  scanned: number;
  enqueued: number;
  continued: boolean;
}
