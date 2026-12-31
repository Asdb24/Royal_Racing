import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { Currency } from '@/modules/admin';
import {
  formatContentArrayValue,
  formatContentFieldLabel,
  formatContentScalarValue,
} from './format-audit-content';
import { formatOperationalDateTime } from './format-operational-time';

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export interface AuditFormatContext {
  locale: Locale;
  currency?: Currency;
  entity?: string;
  t: (key: string, values?: Record<string, string | number>) => string;
  tStatus?: (key: string) => string;
  tRoles?: (key: string) => string;
  tStands?: (key: string) => string;
  tOrderStatus?: (key: string) => string;
  tRefundStatus?: (key: string) => string;
  tJobKinds?: (key: string) => string;
  tContent?: (key: string) => string;
  tResaleStatus?: (key: string) => string;
  tPackageStatus?: (key: string) => string;
}

const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};
const LIST_SEP: Record<Locale, string> = { en: ', ', ja: '、', vi: ', ' };
const ID_LIST_FIELDS = new Set(['closedPackageIds', 'raceDayIds']);

const KNOWN_FIELDS = new Set([
  'holdMinutes', 'holdExtensions', 'ticketsPerDay', 'salesCloseMinutes',
  'transferExpiryHours', 'waitlistOfferMinutes', 'ballotClaimHours',
  'maxAlertsPerUser', 'firstRaceAt', 'timeEstimated', 'dateStatus', 'soldTicketCount',
  'discountBps', 'venueId', 'isDemo', 'slug', 'raceDayId', 'raceDayIds', 'claimWindowHours',
  'seedCommitment', 'entriesDigest', 'winnerCount', 'loserCount',
  'expiredImmediatelyCount', 'lotteryCancelled', 'closedPackageIds',
  'refundFullHours', 'refundPartialHours', 'refundPartialBps', 'refundPolicy',
  'status', 'role', 'gateOpen', 'refundMinor', 'refundedMinor', 'refundId',
  'currency', 'note', 'resuming', 'expiredOrders', 'refundedOrders',
  'remainingPendingOrders', 'remainingPaidOrders', 'actorRevokedDuringRun',
  'kind', 'attempt', 'bend', 'main', 'finish', 'standing',
  'name', 'nameEn', 'nameJa', 'country', 'version', 'file',
  'added', 'changed', 'unchanged', 'missing', 'retired', 'retiredKeys',
  'retireMissing', 'overwriteAdminEdits', 'contentHash', 'venueSlug',
]);

const MONEY_FIELDS = new Set([
  'refundMinor',
  'refundedMinor',
  'bend',
  'main',
  'finish',
  'standing',
]);

const STAND_CODES = new Set(['bend', 'main', 'finish', 'standing']);
const RACE_DAY_STATUSES = new Set(['draft', 'on_sale', 'closed', 'finished', 'cancelled']);
const ORDER_STATUSES = new Set([
  'pending',
  'paid',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
]);
const PACKAGE_STATUSES = new Set(['draft', 'on_sale', 'closed', 'cancelled']);
const LOTTERY_STATUSES = new Set(['scheduled', 'open', 'claim_window', 'completed', 'cancelled']);
const DATE_STATUSES = new Set(['confirmed', 'tentative']);
const RESALE_STATUSES = new Set([
  'listed',
  'held',
  'sold',
  'withdrawn',
  'expired',
  'cancelled_by_system',
]);
const REFUND_STATUSES = new Set(['queued', 'sent', 'succeeded', 'failed']);
const OUTBOX_STATUSES = new Set(['queued', 'done', 'dead']);
const ROLE_VALUES = new Set(['customer', 'gate', 'admin']);
const JOB_KINDS = new Set([
  'order_paid_mail',
  'late_refund_mail',
  'ticket_cancelled_mail',
  'send_refund',
  'expire_payment',
  'transfer_invite_mail',
  'transfer_accepted_mail',
  'transfer_recalled_mail',
  'transfer_returned_mail',
  'transfer_cancelled_mail',
  'advance_waitlist',
  'waitlist_offer_mail',
  'waitlist_skipped_mail',
  'waitlist_cancelled_mail',
  'ballot_won_mail',
  'ballot_lost_mail',
  'ballot_expired_mail',
  'resale_sold_mail',
  'dispatch_race_alerts',
  'race_alert_mail',
]);

function readCurrency(obj: Record<string, unknown>): Currency | undefined {
  const raw = obj.currency;
  return raw === 'USD' || raw === 'JPY' ? raw : undefined;
}

function isRefundPolicyRecord(
  val: unknown,
): val is { fullBeforeHours: number; partialBeforeHours: number; partialBps: number } {
  if (typeof val !== 'object' || val === null) return false;
  const rec = val as Record<string, unknown>;
  return (
    typeof rec.fullBeforeHours === 'number' &&
    typeof rec.partialBeforeHours === 'number' &&
    typeof rec.partialBps === 'number'
  );
}

function formatFieldLabel(key: string, ctx: AuditFormatContext): string {
  const contentLabel = formatContentFieldLabel(key, ctx.entity, ctx.tContent);
  if (contentLabel !== null) {
    return contentLabel;
  }
  if (STAND_CODES.has(key) && ctx.tStands) {
    return ctx.tStands(key);
  }
  if (KNOWN_FIELDS.has(key)) {
    return ctx.t(`fields.${key}`);
  }
  return key;
}

function formatStatusValue(val: string, ctx: AuditFormatContext): string {
  if (ctx.entity === 'venue') {
    const venueStatus = formatContentScalarValue('status', val, ctx.entity, ctx.tContent);
    if (venueStatus !== null) return venueStatus;
  }
  if (ctx.entity === 'race_day' && RACE_DAY_STATUSES.has(val) && ctx.tStatus) {
    return ctx.tStatus(val);
  }
  if (ctx.entity === 'package' && PACKAGE_STATUSES.has(val) && ctx.tPackageStatus) {
    return ctx.tPackageStatus(val);
  }
  if (ctx.entity === 'order' && ORDER_STATUSES.has(val) && ctx.tOrderStatus) {
    return ctx.tOrderStatus(val);
  }
  if (ctx.entity === 'refund' && REFUND_STATUSES.has(val) && ctx.tRefundStatus) {
    return ctx.tRefundStatus(val);
  }
  if (ctx.entity === 'outbox' && OUTBOX_STATUSES.has(val)) {
    return ctx.t(`outboxStatus.${val}`);
  }
  if (ctx.entity === 'lottery' && LOTTERY_STATUSES.has(val)) {
    return ctx.t(`lotteryStatus.${val}`);
  }
  if (ctx.entity === 'resale_listing' && RESALE_STATUSES.has(val) && ctx.tResaleStatus) {
    return ctx.tResaleStatus(val);
  }
  return val;
}

function formatStringValue(key: string, val: string, ctx: AuditFormatContext): string {
  if (ISO_UTC_RE.test(val)) return formatOperationalDateTime(new Date(val), ctx.locale);
  if (key === 'role' && ROLE_VALUES.has(val) && ctx.tRoles) return ctx.tRoles(val);
  if (key === 'status') return formatStatusValue(val, ctx);
  if (key === 'dateStatus' && DATE_STATUSES.has(val)) return ctx.t(`dateStatusValues.${val}`);
  if (key === 'kind') {
    if (ctx.entity === 'venue_event') {
      return formatContentScalarValue(key, val, ctx.entity, ctx.tContent) ?? val;
    }
    if (JOB_KINDS.has(val) && ctx.tJobKinds) return ctx.tJobKinds(val);
  }
  return formatContentScalarValue(key, val, ctx.entity, ctx.tContent) ?? val;
}

function formatEntryValue(
  key: string,
  val: unknown,
  resolvedCurrency: Currency | undefined,
  ctx: AuditFormatContext,
): string {
  if (val === null || val === undefined) return ctx.t('emptyValue');
  if (key === 'refundPartialBps' && typeof val === 'number') {
    return `${Math.round(val / 100)}%`;
  }
  if (key === 'refundPolicy' && isRefundPolicyRecord(val)) {
    return ctx.t('policySummary', {
      fullHours: val.fullBeforeHours,
      partialHours: val.partialBeforeHours,
      percent: Math.round(val.partialBps / 100),
    });
  }
  if (typeof val === 'boolean') {
    if (key === 'gateOpen') return val ? ctx.t('gateOpen') : ctx.t('gateClosed');
    return val ? ctx.t('boolYes') : ctx.t('boolNo');
  }
  if (MONEY_FIELDS.has(key) && typeof val === 'number' && Number.isSafeInteger(val)) {
    if (resolvedCurrency) return formatMoney(val, resolvedCurrency, ctx.locale);
    return new Intl.NumberFormat(INTL_LOCALE[ctx.locale]).format(val);
  }
  if (typeof val === 'string') return formatStringValue(key, val, ctx);
  if (Array.isArray(val) && val.every((item) => typeof item === 'number')) {
    if (val.length === 0) return ctx.t('emptyValue');
    if (ID_LIST_FIELDS.has(key)) {
      return val.map((id) => `#${id}`).join(LIST_SEP[ctx.locale]);
    }
    const fmt = new Intl.NumberFormat(INTL_LOCALE[ctx.locale]);
    return val.map((n) => fmt.format(n)).join(LIST_SEP[ctx.locale]);
  }
  if (Array.isArray(val) && val.every((item) => typeof item === 'string')) {
    if (val.length === 0) return ctx.t('emptyValue');
    return formatContentArrayValue(key, val, ctx.tContent) ?? val.join(LIST_SEP[ctx.locale]);
  }
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function formatAuditObject(
  obj: Record<string, unknown> | null,
  ctx: AuditFormatContext,
): string {
  if (!obj || Object.keys(obj).length === 0) {
    return ctx.t('emptyValue');
  }
  const resolvedCurrency = readCurrency(obj) ?? ctx.currency;
  return Object.entries(obj)
    .map(([key, val]) => {
      const label = formatFieldLabel(key, ctx);
      const formatted = formatEntryValue(key, val, resolvedCurrency, ctx);
      return `${label}: ${formatted}`;
    })
    .join(', ');
}
