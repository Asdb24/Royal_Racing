import { MAX_PG_INT4 } from '@/db/int4';
import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type Db } from '@/db/client';
import { orderAddOns, orders, payments } from '@/db/schema';
import { evaluateHeldOrderRaceDay, lockRaceDayForShare } from '@/modules/booking/hold-tx';
import { enqueue } from '@/modules/outbox';
import { cleanupFailedCheckoutStart, recordOrphanedSession } from './checkout-cleanup';
import type { Currency, Gateway, Locale } from './events';
import { getGateway, type PaymentGatewayRegistry } from './gateways';

export type CheckoutError =
  | 'NOT_FOUND' | 'EXPIRED' | 'ADD_ON_SOLD_OUT'
  | 'GATEWAY_UNAVAILABLE' | 'INVALID_BILLING' | 'TOO_MANY_REQUESTS';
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

async function reserveOrderAddOns(
  tdb: Db, orderId: number, raceDayId: number, currency: Currency,
  requested: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>, now: Date,
): Promise<number> {
  await tdb.delete(orderAddOns).where(eq(orderAddOns.orderId, orderId));
  if (requested.length === 0) return 0;
  const idList = sql.join(requested.map((a) => sql`${a.raceDayAddOnId}::int`), sql`, `);
  // Lock race_day_add_ons first, then read usage in a SEPARATE statement so READ COMMITTED sees post-lock commits.
  const locked = await queryRows<{ id: number; price_minor: number; currency: Currency; capacity: number }>(
    tdb,
    sql`
      SELECT id, price_minor, currency, capacity
      FROM race_day_add_ons
      WHERE id IN (${idList}) AND race_day_id = ${raceDayId}
      ORDER BY id FOR UPDATE
    `,
  );
  if (locked.length !== requested.length) throw new CheckoutRollback('ADD_ON_SOLD_OUT');
  const usedRows = await queryRows<{ race_day_add_on_id: number; used: number }>(
    tdb,
    sql`
      SELECT oa.race_day_add_on_id, COALESCE(sum(oa.quantity), 0)::int AS used
      FROM order_add_ons oa JOIN orders o ON o.id = oa.order_id
      WHERE oa.race_day_add_on_id IN (${idList})
        AND oa.order_id <> ${orderId} AND oa.cancelled_at IS NULL
        AND (o.status IN ('paid', 'partially_refunded') OR (o.status = 'pending' AND o.expires_at > ${now.toISOString()}::timestamptz))
      GROUP BY oa.race_day_add_on_id
    `,
  );
  const byId = new Map(locked.map((r) => [Number(r.id), r]));
  const usedById = new Map(usedRows.map((r) => [Number(r.race_day_add_on_id), Number(r.used)]));
  let addOnsMinor = 0;
  for (const choice of requested) {
    const row = byId.get(choice.raceDayAddOnId)!;
    const used = usedById.get(choice.raceDayAddOnId) ?? 0;
    if (row.currency !== currency || used + choice.quantity > Number(row.capacity)) {
      throw new CheckoutRollback('ADD_ON_SOLD_OUT');
    }
    await tdb.insert(orderAddOns).values({
      orderId, raceDayAddOnId: choice.raceDayAddOnId, quantity: choice.quantity, unitMinor: Number(row.price_minor), currency,
    });
    addOnsMinor += Number(row.price_minor) * choice.quantity;
  }
  return addOnsMinor;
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

async function prepareCheckoutTx(
  tdb: Db, input: StartCheckoutInput, billing: { companyName?: string; address?: string; taxId?: string } | null,
  addOns: ReadonlyArray<{ raceDayAddOnId: number; quantity: number }>,
) {
  const ref = (await queryRows<{ id: number; race_day_id: number }>(
    tdb, sql`SELECT id, race_day_id FROM orders WHERE code = ${input.orderCode} AND user_id = ${input.userId}`,
  ))[0];
  if (!ref) throw new CheckoutRollback('NOT_FOUND');

  // Canonical lock order: race_days -> users -> orders -> payments -> race_day_add_ons
  const lockedDay = await lockRaceDayForShare(tdb, Number(ref.race_day_id));
  await tdb.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
  const order = (await queryRows<{ id: number; status: string; currency: Currency; total_minor: number; add_ons_minor: number; expires_at: Date | string }>(
    tdb, sql`SELECT id, status, currency, total_minor, add_ons_minor, expires_at FROM orders WHERE id = ${ref.id} AND user_id = ${input.userId} FOR UPDATE`,
  ))[0];
  if (!order) throw new CheckoutRollback('NOT_FOUND');
  if (order.status !== 'pending') throw new CheckoutRollback('EXPIRED');

  const openPayments = await queryRows<{ id: number; gateway: Gateway; gateway_ref: string }>(
    tdb, sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${order.id} AND status = 'open' ORDER BY id FOR UPDATE`,
  );
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (new Date(order.expires_at).getTime() <= now.getTime()) throw new CheckoutRollback('EXPIRED');
  if (evaluateHeldOrderRaceDay(lockedDay, now) !== 'OPEN') throw new CheckoutRollback('EXPIRED');
  await checkCheckoutRateLimit(tdb, input.userId, now);
  await expireOpenPayments(tdb, openPayments);

  const nextAddOnsMinor = await reserveOrderAddOns(tdb, Number(order.id), Number(ref.race_day_id), order.currency, addOns, now);
  const nextTotalMinor = Number(order.total_minor) - Number(order.add_ons_minor) + nextAddOnsMinor;
  if (!Number.isSafeInteger(nextAddOnsMinor) || !Number.isSafeInteger(nextTotalMinor) || nextTotalMinor > MAX_PG_INT4) {
    throw new CheckoutRollback('ADD_ON_SOLD_OUT');
  }
  await tdb.update(orders).set({ billing, addOnsMinor: nextAddOnsMinor, totalMinor: nextTotalMinor }).where(eq(orders.id, Number(order.id)));

  const [created] = await tdb.insert(payments).values({
    orderId: Number(order.id), gateway: input.gateway, gatewayRef: `pending:${crypto.randomUUID()}`,
    amountMinor: nextTotalMinor, currency: order.currency, status: 'open', createdAt: now,
  }).returning({ id: payments.id });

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
