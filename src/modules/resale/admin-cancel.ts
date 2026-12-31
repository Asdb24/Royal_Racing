import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { requireActor, verifyActorRow } from '@/modules/access';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Locale, Result, Role, Viewer } from '@/modules/identity';
import { enqueue } from '@/modules/outbox';
import { recordAudit } from '@/modules/admin/audit';
import type { AdminCancelResaleError, ResaleListingStatus } from './types';

const MAX_NOTE_LENGTH = 500;
const MAX_CANCEL_RETRIES = 3;

class AdminCancelResaleRollback extends Error {
  readonly code: AdminCancelResaleError | 'HELD_ORDER_CHANGED';
  constructor(code: AdminCancelResaleError | 'HELD_ORDER_CHANGED') {
    super(code);
    this.code = code;
  }
}

interface LockedOrderRow {
  id: number;
  status: string;
  expires_at: Date | string;
}

async function lockAdminAndBuyerUsers(tdb: Db, actorId: string, heldBuyerId: string | null) {
  const userIds = [...new Set([actorId, ...(heldBuyerId ? [heldBuyerId] : [])])].sort();
  const rows = await queryRows<{
    id: string;
    name: string;
    email: string;
    email_verified: boolean;
    role: Role;
    locale: Locale;
    is_demo: boolean;
    demo_expires_at: Date | string | null;
    db_now: Date | string;
  }>(
    tdb,
    sql`SELECT id, name, email, email_verified, role, locale, is_demo, demo_expires_at, clock_timestamp() AS db_now FROM users WHERE id = ANY(${sql.param(userIds)}::text[]) ORDER BY id ASC FOR UPDATE`,
  );
  const a = rows.find((r) => r.id === actorId);
  return verifyActorRow(
    a && {
      id: a.id,
      name: a.name,
      email: a.email,
      emailVerified: a.email_verified,
      role: a.role,
      locale: a.locale,
      isDemo: Boolean(a.is_demo),
      demoExpiresAt: a.demo_expires_at,
      dbNow: a.db_now,
    },
    ['admin'],
  );
}

async function runAdminCancelResaleTx(
  tdb: Db,
  actor: Viewer,
  input: { listingId: number; note: string },
): Promise<{ id: number; status: 'cancelled_by_system' }> {
  const [ref] = await queryRows<{
    race_day_id: number; seller_order_id: number; ticket_id: number; seat_id: number; held_by_order_id: number | null; held_buyer_id: string | null;
  }>(tdb, sql`
    SELECT rl.race_day_id, rl.seller_order_id, rl.ticket_id, rl.seat_id, rl.held_by_order_id, ho.user_id AS held_buyer_id
    FROM resale_listings rl LEFT JOIN orders ho ON ho.id = rl.held_by_order_id WHERE rl.id = ${input.listingId}
  `);
  if (!ref) {
    const auth = await lockAdminAndBuyerUsers(tdb, actor.id, null);
    if (!auth.ok) throw new AdminCancelResaleRollback(auth.error);
    throw new AdminCancelResaleRollback('NOT_FOUND');
  }
  const preHeldId = ref.held_by_order_id === null ? null : Number(ref.held_by_order_id);
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${Number(ref.race_day_id)} FOR SHARE`);
  const auth = await lockAdminAndBuyerUsers(tdb, actor.id, ref.held_buyer_id);
  if (!auth.ok) throw new AdminCancelResaleRollback(auth.error);
  const orderIds = [...new Set([Number(ref.seller_order_id), ...(preHeldId !== null ? [preHeldId] : [])])].sort((a, b) => a - b);
  const lockedOrders = await queryRows<LockedOrderRow>(
    tdb, sql`SELECT id, status, expires_at FROM orders WHERE id = ANY(${sql.param(orderIds)}::int[]) ORDER BY id ASC FOR UPDATE`,
  );
  const openPayments = preHeldId !== null
    ? await queryRows<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>(
        tdb, sql`SELECT id, gateway, gateway_ref FROM payments WHERE order_id = ${preHeldId} AND status = 'open' ORDER BY id ASC FOR UPDATE`,
      )
    : [];
  await tdb.execute(sql`SELECT id FROM seats WHERE id = ${Number(ref.seat_id)} FOR NO KEY UPDATE`);
  if (preHeldId !== null) {
    await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${preHeldId} AND state = 'held' ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`);
  }
  await tdb.execute(sql`SELECT id FROM tickets WHERE id = ${Number(ref.ticket_id)} FOR UPDATE`);
  const [listing] = await queryRows<{ status: ResaleListingStatus; held_by_order_id: number | null; is_demo: boolean }>(
    tdb, sql`SELECT status, held_by_order_id, is_demo FROM resale_listings WHERE id = ${input.listingId} FOR UPDATE`,
  );
  if (!listing) throw new AdminCancelResaleRollback('NOT_FOUND');
  const curHeldId = listing.held_by_order_id === null ? null : Number(listing.held_by_order_id);
  if (curHeldId !== preHeldId) throw new AdminCancelResaleRollback('HELD_ORDER_CHANGED');
  if (checkDemoAdminAction(auth.value, 'cancelAdminResaleListingAction', { targetIsDemo: Boolean(listing.is_demo) }) !== 'ALLOW') {
    throw new AdminCancelResaleRollback('DEMO_READ_ONLY');
  }
  if (listing.status !== 'listed' && listing.status !== 'held') throw new AdminCancelResaleRollback('LISTING_NOT_AVAILABLE');
  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  await closeHeldOrderForAdminCancel(tdb, lockedOrders.find((o) => Number(o.id) === curHeldId), openPayments, new Date(clockRow!.now));
  await tdb.execute(sql`
    UPDATE resale_listings SET status = 'cancelled_by_system'::resale_listing_status,
      held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = ${new Date(clockRow!.now).toISOString()}::timestamptz
    WHERE id = ${input.listingId}
  `);
  await recordAudit(tdb, {
    actorId: auth.value.id, action: 'resale_listing.cancel', entity: 'resale_listing', entityId: String(input.listingId),
    before: { status: listing.status }, after: { status: 'cancelled_by_system', note: input.note },
  });
  return { id: input.listingId, status: 'cancelled_by_system' };
}

/** A hold that still had time left was cancelled by staff; only one that ran out has expired. */
async function closeHeldOrderForAdminCancel(
  tdb: Db,
  heldOrder: LockedOrderRow | undefined,
  openPayments: ReadonlyArray<{ id: number; gateway: 'stripe' | 'simulator'; gateway_ref: string }>,
  now: Date,
): Promise<void> {
  if (!heldOrder || heldOrder.status !== 'pending') return;
  for (const p of openPayments) {
    await tdb.execute(sql`UPDATE payments SET status = 'expired'::payment_status WHERE id = ${Number(p.id)}`);
    await enqueue(tdb, { kind: 'expire_payment', payload: { paymentId: Number(p.id), gateway: p.gateway, gatewayRef: p.gateway_ref }, dedupeKey: `expire_payment:${Number(p.id)}` });
  }
  const status = new Date(heldOrder.expires_at).getTime() <= now.getTime() ? 'expired' : 'cancelled';
  await tdb.execute(sql`UPDATE orders SET status = ${status}::order_status WHERE id = ${Number(heldOrder.id)}`);
}

export async function adminCancelResaleListing(
  db: Db,
  actor: Viewer | null,
  input: { listingId: number; note: string },
): Promise<Result<{ id: number; status: 'cancelled_by_system' }, AdminCancelResaleError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  const note = input.note.trim();
  if (!note) return { ok: false, error: 'NOTE_REQUIRED' };
  if (note.length > MAX_NOTE_LENGTH) return { ok: false, error: 'NOTE_TOO_LONG' };
  if (!isPgId(input.listingId)) return { ok: false, error: 'NOT_FOUND' };
  for (let attempt = 1; attempt <= MAX_CANCEL_RETRIES; attempt++) {
    try {
      const value = await db.transaction((tx) => runAdminCancelResaleTx(tx as unknown as Db, preAuth.value, { listingId: input.listingId, note }));
      return { ok: true, value };
    } catch (err) {
      if (err instanceof AdminCancelResaleRollback) {
        if (err.code === 'HELD_ORDER_CHANGED') {
          if (attempt < MAX_CANCEL_RETRIES) continue;
          return { ok: false, error: 'LISTING_NOT_AVAILABLE' };
        }
        return { ok: false, error: err.code };
      }
      throw err;
    }
  }
  return { ok: false, error: 'LISTING_NOT_AVAILABLE' };
}
