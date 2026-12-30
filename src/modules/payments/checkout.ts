import { MAX_PG_INT4 } from '@/db/int4';
import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type Db } from '@/db/client';
import { orders, payments } from '@/db/schema';
import {
  evaluateHeldOrderRaceDay,
  evaluateRaceDayOpen,
  getLimits,
  lockLotteriesForShare,
  lockRaceDaysForShare,
} from '@/modules/booking';
import { enqueue } from '@/modules/outbox';
import {
  lockAddOnsForCheckout,
  lockLotteryEntryForShare,
  reserveOrderAddOns,
} from './checkout-add-ons';
import { cleanupFailedCheckoutStart, recordOrphanedSession } from './checkout-cleanup';
import type { Currency, Gateway, Locale } from './events';
import { getGateway, type PaymentGatewayRegistry } from './gateways';

export type CheckoutError =
  | 'NOT_FOUND' | 'EXPIRED' | 'ADD_ON_SOLD_OUT'
  | 'GATEWAY_UNAVAILABLE' | 'INVALID_BILLING' | 'INVALID_SELECTION' | 'TOO_MANY_REQUESTS';
export type CheckoutResult<T, E> = { ok: true; value: T } | { ok: false; error: E };

const CHECKOUT_RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;
const MAX_ADD_ON_ENTRIES = 20;
const MAX_ADD_ON_QTY = 10;

export const billingInputSchema = z
  .object({
    companyName: z.string().trim().max(200).optional(),
    address: z.string().trim().max(400).optional(),
    taxId: z.string().trim().max(64).optional(),
  })
  .strict();
export const addOnChoiceSchema = z.object({
  raceDayAddOnId: z.number().int().positive().max(MAX_PG_INT4),
  quantity: z.number().int().positive().max(10),
});

export interface StartCheckoutInput {
  userId: string; orderCode: string; gateway: Gateway; locale: Locale; returnUrl: string;
  billing?: { companyName?: string; address?: string; taxId?: string } | null;
  addOns?: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>;
}

class CheckoutRollback extends Error {
  readonly code: CheckoutError;
  constructor(code: CheckoutError) {
    super(code);
    this.code = code;
  }
}

function isSafeReturnUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function normalizeBilling(raw: StartCheckoutInput['billing']) {
  if (!raw) return { ok: true as const, value: null };
  const parsed = billingInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const };
  const cleaned = {
    ...(parsed.data.companyName ? { companyName: parsed.data.companyName } : {}),
    ...(parsed.data.address ? { address: parsed.data.address } : {}),
    ...(parsed.data.taxId ? { taxId: parsed.data.taxId } : {}),
  };
  return { ok: true as const, value: Object.keys(cleaned).length > 0 ? cleaned : null };
}

function mergeAddOnChoices(choices: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>) {
  if (choices.length > MAX_ADD_ON_ENTRIES) return null;
  const byId = new Map<number, number>();
  for (const raw of choices) {
    const parsed = addOnChoiceSchema.safeParse(raw);
    if (!parsed.success) return null;
    const nextQty = (byId.get(parsed.data.raceDayAddOnId) ?? 0) + parsed.data.quantity;
    if (nextQty > MAX_ADD_ON_QTY) return null;
    byId.set(parsed.data.raceDayAddOnId, nextQty);
  }
  return [...byId.entries()].map(([raceDayAddOnId, quantity]) => ({ raceDayAddOnId, quantity })).sort((a, b) => a.raceDayAddOnId - b.raceDayAddOnId);
}

async function expireOpenPayments(tdb: Db, openPayments: Array<{ id: number; gateway: Gateway; gateway_ref: string }>) {
  for (const prev of openPayments) {
    const prevId = Number(prev.id);
    await tdb.update(payments).set({ status: 'expired' }).where(eq(payments.id, prevId));
    await enqueue(tdb, {
      kind: 'expire_payment', payload: { paymentId: prevId, gateway: prev.gateway, gatewayRef: prev.gateway_ref },
      dedupeKey: `expire_payment:${prevId}`,
    });
  }
}

async function checkCheckoutRateLimit(tdb: Db, userId: string, now: Date) {
  const since = new Date(now.getTime() - RATE_WINDOW_MS).toISOString();
  const c = Number((await queryRows<{ c: number }>(
    tdb,
    sql`SELECT count(*)::int AS c FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.user_id = ${userId} AND p.created_at > ${since}::timestamptz`,
  ))[0]!.c);
  if (c >= CHECKOUT_RATE_LIMIT) throw new CheckoutRollback('TOO_MANY_REQUESTS');
}

async function assertCheckoutEligibility(
  tdb: Db,
  userId: string,
  order: { expires_at: Date | string; package_id: number | null; lottery_entry_id: number | null },
  orderDayIds: readonly number[],
  lockedDaysMap: Awaited<ReturnType<typeof lockRaceDaysForShare>>,
  lockedPkg: { status: string } | null,
  lottery: Awaited<ReturnType<typeof lockLotteriesForShare>>[number] | null,
  lotteryEntry: Awaited<ReturnType<typeof lockLotteryEntryForShare>>,
  now: Date,
): Promise<void> {
  if (new Date(order.expires_at).getTime() <= now.getTime()) throw new CheckoutRollback('EXPIRED');
  if (order.package_id !== null && (!lockedPkg || lockedPkg.status === 'cancelled')) throw new CheckoutRollback('EXPIRED');
  if (orderDayIds.some((id) => evaluateHeldOrderRaceDay(lockedDaysMap.get(id) ?? null, now) !== 'OPEN')) {
    throw new CheckoutRollback('EXPIRED');
  }
  if (order.lottery_entry_id !== null) {
    const validLottery = lottery !== null && lottery.status === 'claim_window' && lottery.claimEndsAt !== null && lottery.claimEndsAt.getTime() > now.getTime();
    const validEntry = lotteryEntry !== null && lotteryEntry.user_id === userId && lotteryEntry.status === 'won' && lotteryEntry.claim_expires_at !== null && new Date(lotteryEntry.claim_expires_at).getTime() > now.getTime();
    if (!validLottery || !validEntry) throw new CheckoutRollback('EXPIRED');
  }
}

async function prepareCheckoutTx(
  tdb: Db, input: StartCheckoutInput, billing: { companyName?: string; address?: string; taxId?: string } | null,
  addOns: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>,
) {
  const ref = (await queryRows<{ id: number; race_day_id: number; package_id: number | null; lottery_entry_id: number | null; resale_listing_id: number | null }>(
    tdb, sql`SELECT id, race_day_id, package_id, lottery_entry_id, resale_listing_id FROM orders WHERE code = ${input.orderCode} AND user_id = ${input.userId}`,
  ))[0];
  if (!ref) throw new CheckoutRollback('NOT_FOUND');
  const refResaleId = ref.resale_listing_id === null ? null : Number(ref.resale_listing_id);
  if (refResaleId !== null && addOns.length > 0) throw new CheckoutRollback('INVALID_SELECTION');
  const dayRows = await queryRows<{ race_day_id: number }>(tdb, sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${Number(ref.id)} ORDER BY race_day_id ASC`);
  const orderDayIds = [...new Set([Number(ref.race_day_id), ...dayRows.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b);
  const refEntryId = ref.lottery_entry_id === null ? null : Number(ref.lottery_entry_id);
  const refPkgId = ref.package_id === null ? null : Number(ref.package_id);
  // Canonical lock order: race_days -> packages -> lotteries -> users -> orders -> payments -> race_day_add_ons -> resale_listings -> lottery_entries
  const lockedDaysMap = await lockRaceDaysForShare(tdb, orderDayIds);
  const lockedPkg = refPkgId !== null ? (await queryRows<{ status: string }>(tdb, sql`SELECT status FROM packages WHERE id = ${refPkgId} FOR SHARE`))[0] ?? null : null;
  const lottery = refEntryId !== null ? (await lockLotteriesForShare(tdb, orderDayIds)).find((l) => l.raceDayId === Number(ref.race_day_id)) ?? null : null;
  await tdb.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
  const order = (await queryRows<{ id: number; status: string; currency: Currency; total_minor: number; add_ons_minor: number; expires_at: Date | string; lottery_entry_id: number | null; package_id: number | null; resale_listing_id: number | null; is_demo: boolean }>(
    tdb, sql`SELECT id, status, currency, total_minor, add_ons_minor, expires_at, lottery_entry_id, package_id, resale_listing_id, is_demo FROM orders WHERE id = ${ref.id} AND user_id = ${input.userId} FOR UPDATE`,
  ))[0];
  if (!order) throw new CheckoutRollback('NOT_FOUND');
  const lockedResaleId = order.resale_listing_id === null ? null : Number(order.resale_listing_id);
  if (lockedResaleId !== null && addOns.length > 0) throw new CheckoutRollback('INVALID_SELECTION');
  if (lockedResaleId !== refResaleId || (order.lottery_entry_id === null ? null : Number(order.lottery_entry_id)) !== refEntryId || (order.package_id === null ? null : Number(order.package_id)) !== refPkgId || order.status !== 'pending') {
    throw new CheckoutRollback('EXPIRED');
  }
  const openPayments = await queryRows<{ id: number; gateway: Gateway; gateway_ref: string }>(tdb, sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${order.id} AND status = 'open' ORDER BY id FOR UPDATE`);
  const lockedAddOns = await lockAddOnsForCheckout(tdb, orderDayIds, addOns);
  if (!lockedAddOns) throw new CheckoutRollback('ADD_ON_SOLD_OUT');
  const lockedResale = lockedResaleId !== null
    ? (await queryRows<{ status: string; held_by_order_id: number | null; hold_expires_at: Date | string | null; seller_user_id: string | null; is_demo: boolean }>(
        tdb, sql`SELECT status, held_by_order_id, hold_expires_at, seller_user_id, is_demo FROM resale_listings WHERE id = ${lockedResaleId} FOR SHARE`,
      ))[0] ?? null
    : null;
  const lotteryEntry = refEntryId !== null ? await lockLotteryEntryForShare(tdb, refEntryId) : null;
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  await assertCheckoutEligibility(tdb, input.userId, order, orderDayIds, lockedDaysMap, lockedPkg, lottery, lotteryEntry, now);
  if (lockedResaleId !== null) {
    const limits = await getLimits(tdb);
    const validResale = lockedResale !== null && lockedResale.status === 'held' &&
      Number(lockedResale.held_by_order_id) === Number(order.id) &&
      lockedResale.hold_expires_at !== null && new Date(lockedResale.hold_expires_at).getTime() > now.getTime() &&
      lockedResale.seller_user_id !== null && lockedResale.seller_user_id !== input.userId &&
      Boolean(lockedResale.is_demo) === Boolean(order.is_demo) &&
      evaluateRaceDayOpen(lockedDaysMap.get(Number(ref.race_day_id)) ?? null, now, limits) === 'OPEN';
    if (!validResale) throw new CheckoutRollback('EXPIRED');
  }
  await checkCheckoutRateLimit(tdb, input.userId, now);
  await expireOpenPayments(tdb, openPayments);
  const nextAddOnsMinor = await reserveOrderAddOns(tdb, Number(order.id), order.currency, addOns, lockedAddOns, now);
  if (nextAddOnsMinor === null) throw new CheckoutRollback('ADD_ON_SOLD_OUT');
  const nextTotalMinor = Number(order.total_minor) - Number(order.add_ons_minor) + nextAddOnsMinor;
  if (!Number.isSafeInteger(nextAddOnsMinor) || !Number.isSafeInteger(nextTotalMinor) || nextTotalMinor > MAX_PG_INT4) throw new CheckoutRollback('ADD_ON_SOLD_OUT');
  await tdb.update(orders).set({ billing, addOnsMinor: nextAddOnsMinor, totalMinor: nextTotalMinor }).where(eq(orders.id, Number(order.id)));
  const [created] = await tdb.insert(payments).values({ orderId: Number(order.id), gateway: input.gateway, gatewayRef: `pending:${crypto.randomUUID()}`, amountMinor: nextTotalMinor, currency: order.currency, status: 'open', createdAt: now }).returning({ id: payments.id });
  return { paymentId: created!.id, currency: order.currency, totalMinor: nextTotalMinor, expiresAt: new Date(order.expires_at) };
}

export async function startCheckout(
  db: Db, gateways: PaymentGatewayRegistry, input: StartCheckoutInput,
): Promise<CheckoutResult<{ url: string }, CheckoutError>> {
  const gateway = getGateway(gateways, input.gateway);
  if (!gateway) return { ok: false, error: 'GATEWAY_UNAVAILABLE' };
  if (!isSafeReturnUrl(input.returnUrl) || (gateway.validateReturnUrl && !gateway.validateReturnUrl(input.returnUrl))) {
    return { ok: false, error: 'INVALID_BILLING' };
  }
  const billing = normalizeBilling(input.billing);
  if (!billing.ok) return { ok: false, error: 'INVALID_BILLING' };
  const addOns = mergeAddOnChoices(input.addOns ?? []);
  if (!addOns) return { ok: false, error: 'ADD_ON_SOLD_OUT' };

  let prepared: Awaited<ReturnType<typeof prepareCheckoutTx>>;
  try {
    prepared = await db.transaction((tx) => prepareCheckoutTx(tx as unknown as Db, input, billing.value, addOns));
  } catch (err) {
    if (err instanceof CheckoutRollback) return { ok: false, error: err.code };
    throw err;
  }

  let started: { ref: string; url: string };
  try {
    started = await gateway.start({
      order: {
        paymentId: prepared.paymentId, orderCode: input.orderCode, currency: prepared.currency,
        totalMinor: prepared.totalMinor, expiresAt: prepared.expiresAt,
        lines: [{ name: `Royal Racing Order ${input.orderCode}`, unitMinor: prepared.totalMinor, quantity: 1 }],
      },
      locale: input.locale, returnUrl: input.returnUrl,
    });
  } catch (err) {
    return cleanupFailedCheckoutStart(db, input, prepared.paymentId, err);
  }
  const updated = await db
    .update(payments).set({ gatewayRef: started.ref })
    .where(sql`${payments.id} = ${prepared.paymentId} AND ${payments.status} = 'open'`)
    .returning({ id: payments.id });
  if (updated.length === 0) {
    await recordOrphanedSession(db, prepared.paymentId, input.gateway, started.ref);
    return { ok: false, error: 'EXPIRED' };
  }
  return { ok: true, value: { url: started.url } };
}
