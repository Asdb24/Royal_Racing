import type { Locale } from '@/i18n/routing';
import type { FormErrorItem } from '@/ui/form-error';
import type { CurrencyCode, StandCode, StandKind } from '@/ui/seats/types';

export type WaitlistStatus =
  | 'waiting'
  | 'offered'
  | 'claimed'
  | 'expired'
  | 'cancelled'
  | 'skipped_limit';

export interface WaitlistHeldSeat {
  row: string;
  number: number;
  type: 'standard' | 'wheelchair' | 'companion';
}

export interface WaitlistEntryDetail {
  id: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  raceDayStatus: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  salesClosed: boolean;
  standId: number;
  standCode: StandCode;
  standKind: StandKind;
  standName: string;
  quantity: number;
  status: WaitlistStatus;
  position: number | null;
  offeredPriceMinor: number | null;
  currency: CurrencyCode;
  offerExpiresAtIso: string | null;
  orderCode: string | null;
  heldSeats: WaitlistHeldSeat[];
  includesWheelchairSeats: boolean;
  isDemo: boolean;
  createdAtIso: string;
  resolvedAtIso: string | null;
}

export interface RaceDayWaitlistData {
  waitlistOfferMinutes: number;
  serverTimeIso: string;
  activeByStandCode: Partial<Record<StandCode, WaitlistEntryDetail>>;
}

export interface WaitlistFormActionState {
  attemptId: number;
  status: 'idle' | 'error' | 'success';
  message?: string;
  errorCode?: string;
  errors: FormErrorItem[];
  fieldErrors: Record<string, string>;
  values?: { quantity?: string };
  joinedEntry?: {
    entryId: number;
    standId: number;
    quantity: number;
    position: number;
  };
  leftEntryId?: number;
}

export const INITIAL_WAITLIST_FORM_STATE: WaitlistFormActionState = {
  attemptId: 0,
  status: 'idle',
  errors: [],
  fieldErrors: {},
};

export interface WaitlistOfferContext {
  locale: Locale;
  slug: string;
  standCode: StandCode;
  standName: string;
}
