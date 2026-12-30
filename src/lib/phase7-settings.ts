export const PHASE7_SETTING_KEYS = {
  transferExpiryHours: 'transfer_expiry_hours',
  waitlistOfferMinutes: 'waitlist_offer_minutes',
  ballotClaimHours: 'ballot_claim_hours',
  maxAlertsPerUser: 'max_alerts_per_user',
} as const;

export interface Phase7Limits {
  transferExpiryHours: number;
  waitlistOfferMinutes: number;
  ballotClaimHours: number;
  maxAlertsPerUser: number;
}

export const DEFAULT_PHASE7_LIMITS: Phase7Limits = {
  transferExpiryHours: 48,
  waitlistOfferMinutes: 30,
  ballotClaimHours: 48,
  maxAlertsPerUser: 50,
};

export const PHASE7_LIMIT_BOUNDS = {
  transferExpiryHours: { min: 1, max: 168 },
  waitlistOfferMinutes: { min: 5, max: 120 },
  ballotClaimHours: { min: 1, max: 168 },
  maxAlertsPerUser: { min: 1, max: 200 },
} as const;
