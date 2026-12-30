import type { AdminSettingsSnapshot } from '@/modules/admin';

export interface NumericFieldSpec {
  id: string;
  name: string;
  labelKey: string;
  hintKey: string;
  min: number;
  max: number;
}

export const HOLD_FIELDS: readonly NumericFieldSpec[] = [
  { id: 'setting-hold-minutes', name: 'holdMinutes', labelKey: 'holdMinutesLabel', hintKey: 'holdMinutesHint', min: 1, max: 120 },
  { id: 'setting-hold-extensions', name: 'holdExtensions', labelKey: 'holdExtensionsLabel', hintKey: 'holdExtensionsHint', min: 0, max: 10 },
  { id: 'setting-tickets-per-day', name: 'ticketsPerDay', labelKey: 'ticketsPerDayLabel', hintKey: 'ticketsPerDayHint', min: 1, max: 20 },
  { id: 'setting-sales-close-minutes', name: 'salesCloseMinutes', labelKey: 'salesCloseMinutesLabel', hintKey: 'salesCloseMinutesHint', min: 0, max: 1440 },
  { id: 'setting-transfer-expiry-hours', name: 'transferExpiryHours', labelKey: 'transferExpiryHoursLabel', hintKey: 'transferExpiryHoursHint', min: 1, max: 168 },
  { id: 'setting-waitlist-offer-minutes', name: 'waitlistOfferMinutes', labelKey: 'waitlistOfferMinutesLabel', hintKey: 'waitlistOfferMinutesHint', min: 5, max: 120 },
  { id: 'setting-ballot-claim-hours', name: 'ballotClaimHours', labelKey: 'ballotClaimHoursLabel', hintKey: 'ballotClaimHoursHint', min: 1, max: 168 },
  { id: 'setting-max-alerts-per-user', name: 'maxAlertsPerUser', labelKey: 'maxAlertsPerUserLabel', hintKey: 'maxAlertsPerUserHint', min: 1, max: 200 },
];

export const REFUND_FIELDS: readonly NumericFieldSpec[] = [
  { id: 'setting-refund-full-hours', name: 'refundFullHours', labelKey: 'refundFullHoursLabel', hintKey: 'refundFullHoursHint', min: 1, max: 8760 },
  { id: 'setting-refund-partial-hours', name: 'refundPartialHours', labelKey: 'refundPartialHoursLabel', hintKey: 'refundPartialHoursHint', min: 0, max: 8760 },
  { id: 'setting-refund-partial-percent', name: 'refundPartialPercent', labelKey: 'refundPartialPercentLabel', hintKey: 'refundPartialPercentHint', min: 0, max: 100 },
];

export function initialSettingsFormValues(initial: AdminSettingsSnapshot): Record<string, string> {
  return {
    holdMinutes: String(initial.values.holdMinutes),
    holdExtensions: String(initial.values.holdExtensions),
    ticketsPerDay: String(initial.values.ticketsPerDay),
    salesCloseMinutes: String(initial.values.salesCloseMinutes),
    transferExpiryHours: String(initial.values.transferExpiryHours),
    waitlistOfferMinutes: String(initial.values.waitlistOfferMinutes),
    ballotClaimHours: String(initial.values.ballotClaimHours),
    maxAlertsPerUser: String(initial.values.maxAlertsPerUser),
    refundFullHours: String(initial.values.refundFullHours),
    refundPartialHours: String(initial.values.refundPartialHours),
    refundPartialPercent: String(Math.round(initial.values.refundPartialBps / 100)),
  };
}
