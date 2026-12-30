import { pgEnum } from 'drizzle-orm/pg-core';

export const countryEnum = pgEnum('country', ['US', 'JP']);
export const venueSurfaceEnum = pgEnum('venue_surface', ['dirt', 'turf', 'synthetic']);
export const directionEnum = pgEnum('direction', ['left', 'right', 'straight']);
export const disciplineEnum = pgEnum('discipline', ['gallop', 'harness', 'banei']);
export const organiserEnum = pgEnum('organiser', ['JRA', 'NAR', 'US']);
export const venueStatusEnum = pgEnum('venue_status', ['active', 'seasonal', 'suspended', 'closed']);
export const eventKindEnum = pgEnum('event_kind', [
  'founding',
  'record',
  'victory',
  'shock',
  'building',
]);
export const raceDayStatusEnum = pgEnum('race_day_status', [
  'draft',
  'on_sale',
  'closed',
  'finished',
  'cancelled',
]);
export const dateStatusEnum = pgEnum('date_status', ['confirmed', 'tentative']);
export const dateRuleEnum = pgEnum('date_rule', [
  'first-sat-may',
  'day-before-first-sat-may',
  'offset-from-anchor',
]);
export const gradeEnum = pgEnum('grade', ['G1', 'G2', 'G3', 'L']);
export const pendingGradeEnum = pgEnum('pending_grade', ['G1', 'G2', 'G3']);
export const raceSurfaceEnum = pgEnum('race_surface', ['dirt', 'turf', 'synthetic', 'jump']);
export const sourceGroupEnum = pgEnum('source_group', [
  'jra-graded',
  'jra-listed',
  'nar-dirt',
  'us-graded',
  'us-listed',
  'nar-local',
  'banei',
  'us-harness',
]);
export const standCodeEnum = pgEnum('stand_code', ['bend', 'main', 'finish', 'standing']);
export const standKindEnum = pgEnum('stand_kind', ['reserved', 'general']);
export const currencyEnum = pgEnum('currency', ['USD', 'JPY']);
export const horseSexEnum = pgEnum('horse_sex', ['horse', 'mare', 'gelding']);
export const silkPatternEnum = pgEnum('silk_pattern', ['chevron', 'hoop', 'diamond', 'spot']);
export const userRoleEnum = pgEnum('user_role', ['customer', 'gate', 'admin']);
export const demoKindEnum = pgEnum('demo_kind', ['customer', 'gate', 'admin']);
export const localeEnum = pgEnum('locale', ['en', 'ja', 'vi']);
export const seatTypeEnum = pgEnum('seat_type', ['standard', 'wheelchair', 'companion']);
export const orderStatusEnum = pgEnum('order_status', [
  'pending',
  'paid',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
]);
export const seatClaimStateEnum = pgEnum('seat_claim_state', ['held', 'sold']);
export const paymentGatewayEnum = pgEnum('payment_gateway', ['stripe', 'simulator']);
export const paymentStatusEnum = pgEnum('payment_status', [
  'open',
  'succeeded',
  'declined',
  'expired',
]);
export const refundReasonEnum = pgEnum('refund_reason', [
  'customer',
  'admin',
  'race_day_cancelled',
  'late_payment',
  'amount_mismatch',
]);
export const refundStatusEnum = pgEnum('refund_status', [
  'queued',
  'sent',
  'succeeded',
  'failed',
]);
export const ticketStatusEnum = pgEnum('ticket_status', ['valid', 'used', 'cancelled']);
export const addOnKindEnum = pgEnum('add_on_kind', ['parking', 'meal', 'shuttle']);
export const invoiceKindEnum = pgEnum('invoice_kind', ['invoice', 'adjustment']);
export const outboxKindEnum = pgEnum('outbox_kind', [
  'order_paid_mail',
  'late_refund_mail',
  'ticket_cancelled_mail',
  'send_refund',
  'expire_payment',
]);
export const checkInResultEnum = pgEnum('check_in_result', [
  'admitted',
  'already_used',
  'wrong_day',
  'invalid',
]);
