export type PackageStatus = 'draft' | 'on_sale' | 'closed' | 'cancelled';
export type PackageCurrency = 'USD' | 'JPY';
export type PackageReservedStandCode = 'bend' | 'main' | 'finish';

export const ALLOWED_PACKAGE_TRANSITIONS: Record<PackageStatus, readonly PackageStatus[]> = {
  draft: ['on_sale', 'cancelled'],
  on_sale: ['closed', 'cancelled'],
  closed: ['on_sale', 'cancelled'],
  cancelled: [],
};

export const PACKAGE_DISCOUNT_BPS_MIN = 0;
export const PACKAGE_DISCOUNT_BPS_MAX = 5_000;

export interface PackageSummary {
  id: number;
  slug: string;
  venueId: number;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  nameEn: string;
  nameJa: string;
  nameVi: string;
  status: PackageStatus;
  discountBps: number;
  currency: PackageCurrency;
  dayCount: number;
  firstDate: string | null;
  lastDate: string | null;
  minPriceMinor: number | null;
  isDemo: boolean;
}

export interface PackageDayInfo {
  raceDayId: number;
  slug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dateStatus: 'confirmed' | 'tentative';
  dayOrder: number;
  featuredRaceNameEn: string | null;
  featuredRaceNameJa: string | null;
}

export interface PackageStandDayPrice {
  raceDayId: number;
  originalPriceMinor: number;
  discountedPriceMinor: number;
}

export interface PackageStandOption {
  standId: number;
  code: PackageReservedStandCode;
  capacity: number;
  covered: boolean;
  currency: PackageCurrency;
  totalOriginalMinor: number;
  totalDiscountedMinor: number;
  perDay: PackageStandDayPrice[];
}

export interface PackageDetail {
  id: number;
  slug: string;
  venueId: number;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  nameEn: string;
  nameJa: string;
  nameVi: string;
  descriptionEn: string;
  descriptionJa: string;
  descriptionVi: string;
  status: PackageStatus;
  discountBps: number;
  version: number;
  currency: PackageCurrency;
  isDemo: boolean;
  days: PackageDayInfo[];
  stands: PackageStandOption[];
}

export type PackageSeatAvailability = 'free' | 'held_by_you' | 'unavailable';

export interface PackageSeatState {
  seatId: number;
  block: number;
  row: string;
  number: number;
  type: 'standard' | 'wheelchair' | 'companion';
  state: PackageSeatAvailability;
  blockedRaceDayIds: number[];
  heldByViewerRaceDayIds: number[];
}

export interface RaceDayPackageBanner {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string;
  nameVi: string;
  discountBps: number;
  currency: PackageCurrency;
  days: PackageDayInfo[];
  minOriginalMinor: number | null;
  minDiscountedMinor: number | null;
  maxSavingsMinor: number | null;
}

export interface PackageAdminRow {
  id: number;
  slug: string;
  venueId: number;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  nameEn: string;
  nameJa: string;
  nameVi: string;
  descriptionEn: string;
  descriptionJa: string;
  descriptionVi: string;
  status: PackageStatus;
  discountBps: number;
  version: number;
  currency: PackageCurrency;
  isDemo: boolean;
  dayCount: number;
  createdAt: Date;
}

export interface PackageAdminDetail extends PackageAdminRow {
  days: PackageDayInfo[];
  stands: PackageStandOption[];
  allowedTransitions: readonly PackageStatus[];
}

export interface CreatePackageInput {
  slug: string;
  venueId: number;
  nameEn: string;
  nameJa: string;
  nameVi: string;
  descriptionEn?: string;
  descriptionJa?: string;
  descriptionVi?: string;
  discountBps: number;
}

export interface UpdatePackageInput {
  packageId: number;
  expectedVersion: number;
  nameEn?: string;
  nameJa?: string;
  nameVi?: string;
  descriptionEn?: string;
  descriptionJa?: string;
  descriptionVi?: string;
  discountBps?: number;
  venueId?: number;
}

export interface SetPackageDaysInput {
  packageId: number;
  expectedVersion: number;
  raceDayIds: readonly number[];
}

export interface ChangePackageStatusInput {
  packageId: number;
  from: PackageStatus;
  to: PackageStatus;
  expectedVersion: number;
}

export type PackageAdminError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'STALE_VERSION'
  | 'PACKAGE_LOCKED'
  | 'PACKAGE_HAS_DAYS'
  | 'ZERO_DISCOUNTED_PRICE'
  | 'INVALID_STATUS'
  | 'INVALID_INPUT'
  | 'SLUG_TAKEN'
  | 'RESERVED_DEMO_SLUG'
  | 'TOO_MANY_REQUESTS'
  | 'BALLOT_ACTIVE'
  | 'DAYS_NOT_READY'
  | 'MIN_DAYS_REQUIRED'
  | 'VENUE_MISMATCH';
