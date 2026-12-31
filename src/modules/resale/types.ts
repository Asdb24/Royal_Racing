import type { Currency, HeldOrder, Locale, StandCode, StandKind } from '@/modules/booking';

export type ResaleListingStatus =
  | 'listed'
  | 'held'
  | 'sold'
  | 'withdrawn'
  | 'expired'
  | 'cancelled_by_system';

export type ResaleError =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'INVALID_PRICE'
  | 'PRICE_ABOVE_ORIGINAL'
  | 'BUNDLE_RESALE_UNSUPPORTED'
  | 'LAST_TICKET_WITH_ADD_ONS'
  | 'TICKET_NOT_VALID'
  | 'TRANSFER_PENDING'
  | 'ALREADY_LISTED'
  | 'LISTING_NOT_AVAILABLE'
  | 'LISTING_CURRENTLY_HELD'
  | 'SELF_PURCHASE_NOT_ALLOWED'
  | 'SALES_CLOSED'
  | 'LIMIT_EXCEEDED'
  | 'TOO_MANY_REQUESTS';

export type ResaleResult<T, E extends ResaleError = ResaleError> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export type ResaleSort = 'price_asc' | 'recent';

/** Public DTO: never includes seller user id, email, name, seller order id, or ticket code. */
export interface PublicResaleListing {
  id: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  firstRaceAt: Date;
  salesCloseAt: Date;
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  raceNameEn: string;
  raceNameJa: string | null;
  standId: number;
  standCode: StandCode;
  standKind: StandKind;
  seatLabel: string | null;
  originalPriceMinor: number;
  askPriceMinor: number;
  currency: Currency;
  status: 'listed' | 'held';
  holdExpiresAt: Date | null;
  listedAt: Date;
}

export interface PublicResaleFilter {
  raceDayId?: number;
  standId?: number;
  currency?: Currency;
  sort?: ResaleSort;
  cursor?: string | null;
  limit?: number;
  viewerIsDemo?: boolean;
}

export interface PublicResalePage {
  items: PublicResaleListing[];
  nextCursor: string | null;
}

export interface ResaleFilterOptions {
  raceDays: Array<{
    id: number;
    slug: string;
    onDate: string;
    venueNameEn: string;
    venueNameJa: string | null;
    raceNameEn: string;
    raceNameJa: string | null;
  }>;
  stands: Array<{
    id: number;
    raceDayId: number;
    code: StandCode;
    kind: StandKind;
  }>;
}

export interface SellerResaleListing {
  id: number;
  ticketCode: string;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  venueNameJa: string | null;
  standCode: StandCode;
  seatLabel: string | null;
  originalPriceMinor: number;
  askPriceMinor: number;
  currency: Currency;
  status: ResaleListingStatus;
  holdExpiresAt: Date | null;
  listedAt: Date;
  soldAt: Date | null;
  resolvedAt: Date | null;
}

export interface AdminResaleListing {
  id: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  standCode: StandCode;
  seatLabel: string | null;
  sellerOrderCode: string;
  sellerEmail: string | null;
  buyerOrderCode: string | null;
  originalPriceMinor: number;
  askPriceMinor: number;
  currency: Currency;
  status: ResaleListingStatus;
  isDemo: boolean;
  demoProtected: boolean;
  listedAt: Date;
  holdExpiresAt: Date | null;
  soldAt: Date | null;
  resolvedAt: Date | null;
}

export interface AdminResaleFilter {
  status?: ResaleListingStatus;
  page?: number;
}

export interface AdminResaleListResult {
  items: AdminResaleListing[];
  total: number;
  page: number;
  pages: number;
}

export type AdminCancelResaleError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'NOTE_REQUIRED'
  | 'NOTE_TOO_LONG'
  | 'LISTING_NOT_AVAILABLE';

export interface CreateResaleListingInput {
  actorId: string;
  ticketCode: string;
  askPriceMinor: number;
}

export interface WithdrawResaleListingInput {
  actorId: string;
  listingId: number;
}

export interface HoldResaleListingInput {
  buyerId: string;
  listingId: number;
  locale: Locale;
}

export interface HoldResaleListingValue {
  order: HeldOrder;
  reusedExisting: boolean;
}

export interface CreatedResaleListingValue {
  id: number;
  ticketCode: string;
  originalPriceMinor: number;
  askPriceMinor: number;
  currency: Currency;
  status: 'listed';
  listedAt: Date;
}

export interface WithdrawnResaleListingValue {
  id: number;
  status: 'withdrawn';
  resolvedAt: Date;
}
