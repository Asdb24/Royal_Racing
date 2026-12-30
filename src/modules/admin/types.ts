import type { Locale, Role } from '@/modules/identity';

export type Country = 'US' | 'JP';
export type Currency = 'USD' | 'JPY';
export type RaceDayStatus = 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
export type StandCode = 'bend' | 'main' | 'finish' | 'standing';
export type StandKind = 'reserved' | 'general';

export interface RefundPolicy {
  fullBeforeHours: number;
  partialBeforeHours: number;
  partialBps: number;
}

export interface AdminSettingsValues {
  holdMinutes: number;
  holdExtensions: number;
  ticketsPerDay: number;
  salesCloseMinutes: number;
  transferExpiryHours: number;
  waitlistOfferMinutes: number;
  ballotClaimHours: number;
  maxAlertsPerUser: number;
  refundFullHours: number;
  refundPartialHours: number;
  refundPartialBps: number;
}

export interface AdminSettingsSnapshot {
  version: number;
  values: AdminSettingsValues;
}

export type SettingsFieldKey = keyof AdminSettingsValues;

export type SettingsFieldErrorCode =
  | 'INVALID_INTEGER'
  | 'OUT_OF_RANGE'
  | 'PARTIAL_AFTER_FULL';

export type UpdateSettingsError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | { code: 'STALE' }
  | { code: 'INVALID'; fields: Partial<Record<SettingsFieldKey, SettingsFieldErrorCode>> };

export interface AuditLogInput {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface AuditLogItem {
  id: number;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: Date;
  currency?: Currency;
}

export interface AuditListResult {
  items: AuditLogItem[];
  total: number;
  page: number;
  pages: number;
}

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: Role;
  locale: Locale;
  createdAt: Date;
}

export interface AdminUserListResult {
  items: AdminUserSummary[];
  total: number;
  page: number;
  pages: number;
  adminCount: number;
}

export type ChangeRoleError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'INVALID_ROLE'
  | 'UNVERIFIED_USER'
  | 'LAST_ADMIN'
  | 'ROLE_CHANGED';

export type GrantAdminError = 'INVALID_EMAIL' | 'NOT_FOUND' | 'EMAIL_NOT_VERIFIED';

export interface AdminOverview {
  raceDayCounts: Record<RaceDayStatus, number>;
  userCounts: Record<Role, number>;
  auditTotal: number;
  recentAudit: AuditLogItem[];
  failedRefundCount: number;
  deadJobCount: number;
}

export interface AdminRaceDaySummary {
  id: number;
  slug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  status: RaceDayStatus;
  dateStatus: 'confirmed' | 'tentative';
  venueNameEn: string;
  venueNameJa: string | null;
  country: Country;
  timezone: string;
  currency: Currency;
  raceCount: number;
  featuredRaceNameEn: string | null;
  featuredRaceNameJa: string | null;
  pricedStandCount: number;
  totalCapacity: number;
  soldCount: number;
  heldCount: number;
  freeCount: number;
}

export interface AdminRaceDayListResult {
  items: AdminRaceDaySummary[];
  total: number;
  page: number;
  pages: number;
}

export interface AdminStandPriceRow {
  standId: number;
  code: StandCode;
  kind: StandKind;
  capacity: number;
  covered: boolean;
  priceMinor: number | null;
  currency: Currency;
  soldCount: number;
  heldCount: number;
  freeCount: number;
  waitingCount: number;
  offeredCount: number;
}

export interface AdminRaceDayRaceRow {
  id: number;
  nameEn: string;
  nameJa: string | null;
  grade: 'G1' | 'G2' | 'G3' | 'L' | null;
  localGrade: string | null;
  surface: 'dirt' | 'turf' | 'synthetic' | 'jump';
  distanceM: number;
  dateStatus: 'confirmed' | 'tentative';
}

export type OnSaleBlockReason = 'NO_PRICES' | 'PAST_CUTOFF';

export interface AdminRaceDayDetail {
  id: number;
  slug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  status: RaceDayStatus;
  dateStatus: 'confirmed' | 'tentative';
  version: number;
  gateOpen: boolean;
  finishBlockedBeforeStart: boolean;
  refundPolicy: RefundPolicy;
  currentDefaultRefundPolicy: RefundPolicy;
  salesCloseMinutes: number;
  venueId: number;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  country: Country;
  region: string;
  timezone: string;
  currency: Currency;
  activeOrderCount: number;
  totalOrderCount: number;
  stands: AdminStandPriceRow[];
  races: AdminRaceDayRaceRow[];
  allowedTransitions: RaceDayStatus[];
  onSaleBlockReasons: OnSaleBlockReason[];
}

export interface StandPriceInput {
  standId: number;
  priceMinor: number;
}

export type MoneyParseError = 'FORMAT' | 'TOO_PRECISE' | 'OUT_OF_RANGE';

export type ChangeStatusError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'STALE_STATUS'
  | 'PAST_CUTOFF'
  | 'VENUE_INACTIVE'
  | 'NO_PRICES'
  | 'BEFORE_FIRST_RACE'
  | 'LOTTERY_ACTIVE';

export type GateOpenError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'GATE_NOT_ALLOWED';

export type UpdatePricesError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'LOCKED_STATUS'
  | 'LOTTERY_ACTIVE'
  | 'ZERO_DISCOUNTED_PRICE'
  | { code: 'STALE' }
  | { code: 'INVALID_PRICE'; standIds: number[] };
