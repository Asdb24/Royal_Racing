import type { TrackDirection } from '@/lib/stand-names';
import type { LocalizedText } from '@/modules/invoicing';

export interface RefundOrderTarget {
  orderId: number;
  reason: 'admin' | 'race_day_cancelled';
  refundKey: string;
  note: string;
  actorId?: string;
  scopeRaceDayId?: number;
}

export interface RefundTxResult {
  refundId: number | null;
  refundMinor: number;
  skipped: boolean;
  authError?: 'UNAUTHENTICATED' | 'FORBIDDEN';
}

export interface RefundActiveTicket {
  id: number;
  code: string;
  race_day_id: number;
  on_date: string;
  direction: TrackDirection;
  venue_name_en: string;
  venue_name_ja: string | null;
  seat_id: number;
  stand_id: number;
  holder_id: string | null;
  status: 'valid' | 'used';
  used_at: Date | string | null;
  price_minor: number;
  stand_code: 'bend' | 'main' | 'finish' | 'standing';
  stand_kind: 'reserved' | 'general';
  row: string;
  number: number;
}

export interface RefundActiveAddOn {
  id: number;
  race_day_id: number;
  on_date: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  kind: 'parking' | 'meal' | 'shuttle';
  name_en: string;
  name_ja: string;
  name_vi: string;
  quantity: number;
  unit_minor: number;
}

export interface RefundPendingTransfer {
  id: number;
  ticket_id: number;
  to_email: string;
}

export interface RefundDayMeta {
  onDate: string;
  direction: TrackDirection;
  venueName: LocalizedText;
  raceName: LocalizedText;
}

export interface RefundLoadContext {
  raceDayId: number;
  onDate: string;
  direction: TrackDirection;
  venueName: LocalizedText;
  raceName: LocalizedText;
  dayMetaById: ReadonlyMap<number, RefundDayMeta>;
  orderId: number;
  userId: string | null;
  isDemo?: boolean;
  currency: 'USD' | 'JPY';
  succeededPaymentId: number;
  paymentAmountMinor: number;
  paymentAlreadyRefundedMinor: number;
  hasRemainingUsedTickets: boolean;
  hasRemainingActiveItems: boolean;
  activeTickets: RefundActiveTicket[];
  activeAddOns: RefundActiveAddOn[];
  pendingTransfers: RefundPendingTransfer[];
  activeResaleListingIds: number[];
  now: Date;
}

export interface RefundOrderPreRead {
  race_day_id: number;
  package_id: number | null;
  user_id: string | null;
  is_demo: boolean;
  dayIds: number[];
  holderIds: string[];
}
