import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { evaluateRaceDayOpen, getLimits, type Currency } from '@/modules/booking';
import { checkDemoResaleAction } from '@/modules/demo';
import type { CreatedResaleListingValue, CreateResaleListingInput, ResaleError, ResaleResult } from './types';

const MAX_LISTINGS_PER_MINUTE = 20;
const RATE_WINDOW_MS = 60_000;

class CreateResaleRollback extends Error {
  readonly code: ResaleError;
  constructor(code: ResaleError) {
    super(code);
    this.code = code;
  }
}

function getPgConstraintError(err: unknown): { code?: string; constraint?: string } {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    const rec = cur as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof rec.code === 'string') {
      return { code: rec.code, constraint: typeof rec.constraint === 'string' ? rec.constraint : undefined };
    }
    cur = rec.cause;
  }
  return {};
}

async function lockCreateContext(
  tdb: Db,
  ref: { ticket_id: number; order_id: number; race_day_id: number; seat_id: number; stand_id: number },
  actorId: string,
) {
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 9 seats -> 11 tickets -> 12 ticket_transfers -> 13 resale_listings
  const [day] = await queryRows<{ status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled'; first_race_at: Date | string }>(
    tdb,
    sql`SELECT status, first_race_at FROM race_days WHERE id = ${ref.race_day_id} FOR SHARE`,
  );
  const [actor] = await queryRows<{ email_verified: boolean; is_demo: boolean }>(
    tdb,
    sql`SELECT email_verified, is_demo FROM users WHERE id = ${actorId} FOR UPDATE`,
  );
  const [order] = await queryRows<{
    id: number; user_id: string | null; status: string; package_id: number | null; currency: Currency; is_demo: boolean;
  }>(
    tdb,
    sql`SELECT id, user_id, status, package_id, currency, is_demo FROM orders WHERE id = ${ref.order_id} FOR UPDATE`,
  );
  await tdb.execute(sql`SELECT id FROM seats WHERE id = ${ref.seat_id} FOR NO KEY UPDATE`);
  const allTickets = await queryRows<{ id: number; holder_id: string | null; status: string; price_minor: number }>(
    tdb,
    sql`
      SELECT t.id, t.holder_id, t.status, oi.price_minor
      FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id
      WHERE t.order_id = ${ref.order_id}
      ORDER BY t.id ASC
      FOR UPDATE OF t
    `,
  );
  const transfers = await queryRows<{ id: number; expires_at: Date | string }>(
    tdb,
    sql`SELECT id, expires_at FROM ticket_transfers WHERE ticket_id = ${ref.ticket_id} AND status = 'pending' ORDER BY id ASC FOR SHARE`,
  );
  const allTicketIds = allTickets.map((t) => Number(t.id));
  const activeListings = allTicketIds.length > 0
    ? await queryRows<{ id: number; ticket_id: number }>(
        tdb,
        sql`SELECT id, ticket_id FROM resale_listings WHERE ticket_id = ANY(${sql.param(allTicketIds)}::int[]) AND status IN ('listed', 'held') ORDER BY id ASC FOR UPDATE`,
      )
    : [];
  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return { day, actor, order, allTickets, transfers, activeListings, now: new Date(clockRow!.now) };
}

async function assertCreateInvariants(
  tdb: Db,
  input: CreateResaleListingInput,
  ref: { ticket_id: number; order_id: number },
  ctx: Awaited<ReturnType<typeof lockCreateContext>>,
) {
  if (!ctx.actor || !ctx.order) throw new CreateResaleRollback('NOT_FOUND');
  if (checkDemoResaleAction({ isDemo: Boolean(ctx.actor.is_demo) }, 'createResaleListing', { targetIsDemo: Boolean(ctx.order.is_demo) }) !== 'ALLOW') {
    throw new CreateResaleRollback('FORBIDDEN');
  }
  const target = ctx.allTickets.find((t) => Number(t.id) === ref.ticket_id);
  if (!target || ctx.order.user_id !== input.actorId || target.holder_id !== input.actorId) {
    throw new CreateResaleRollback('FORBIDDEN');
  }
  if (!ctx.actor.email_verified) throw new CreateResaleRollback('EMAIL_NOT_VERIFIED');
  if (ctx.order.package_id !== null) throw new CreateResaleRollback('BUNDLE_RESALE_UNSUPPORTED');
  if ((ctx.order.status !== 'paid' && ctx.order.status !== 'partially_refunded') || target.status !== 'valid') {
    throw new CreateResaleRollback('TICKET_NOT_VALID');
  }
  const limits = await getLimits(tdb);
  const day = ctx.day ? { status: ctx.day.status, firstRaceAt: new Date(ctx.day.first_race_at) } : null;
  if (evaluateRaceDayOpen(day, ctx.now, limits) !== 'OPEN') throw new CreateResaleRollback('SALES_CLOSED');
  if (ctx.transfers.some((tr) => new Date(tr.expires_at).getTime() > ctx.now.getTime())) {
    throw new CreateResaleRollback('TRANSFER_PENDING');
  }
  const activeTicketSet = new Set(ctx.activeListings.map((l) => Number(l.ticket_id)));
  if (activeTicketSet.has(ref.ticket_id)) throw new CreateResaleRollback('ALREADY_LISTED');

  const [addOnRow] = await queryRows<{ has_active: boolean }>(
    tdb,
    sql`SELECT EXISTS (SELECT 1 FROM order_add_ons WHERE order_id = ${ref.order_id} AND cancelled_at IS NULL) AS has_active`,
  );
  if (addOnRow?.has_active) {
    const otherActiveNonListed = ctx.allTickets.filter(
      (t) => Number(t.id) !== ref.ticket_id && (t.status === 'valid' || t.status === 'used') && !activeTicketSet.has(Number(t.id)),
    ).length;
    if (otherActiveNonListed === 0) throw new CreateResaleRollback('LAST_TICKET_WITH_ADD_ONS');
  }
  const originalPriceMinor = Number(target.price_minor);
  if (input.askPriceMinor > originalPriceMinor) throw new CreateResaleRollback('PRICE_ABOVE_ORIGINAL');
  const sinceIso = new Date(ctx.now.getTime() - RATE_WINDOW_MS).toISOString();
  const [rateRow] = await queryRows<{ c: number }>(
    tdb,
    sql`SELECT count(*)::int AS c FROM resale_listings WHERE seller_user_id = ${input.actorId} AND listed_at > ${sinceIso}::timestamptz`,
  );
  if (Number(rateRow?.c ?? 0) >= MAX_LISTINGS_PER_MINUTE) throw new CreateResaleRollback('TOO_MANY_REQUESTS');
  return { originalPriceMinor, currency: ctx.order.currency, isDemo: Boolean(ctx.order.is_demo) };
}

export async function createResaleListing(
  db: Db,
  input: CreateResaleListingInput,
): Promise<ResaleResult<CreatedResaleListingValue>> {
  if (!input.actorId || !input.ticketCode.trim()) return { ok: false, error: 'NOT_FOUND' };
  if (!Number.isSafeInteger(input.askPriceMinor) || input.askPriceMinor <= 0 || input.askPriceMinor > MAX_PG_INT4) {
    return { ok: false, error: 'INVALID_PRICE' };
  }
  const code = input.ticketCode.trim().toUpperCase();
  const [rawRef] = await queryRows<{ ticket_id: number; order_id: number; race_day_id: number; seat_id: number; stand_id: number }>(
    db,
    sql`
      SELECT t.id AS ticket_id, t.order_id, t.race_day_id, t.seat_id, oi.stand_id
      FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id
      WHERE t.code = ${code}
    `,
  );
  if (!rawRef) return { ok: false, error: 'NOT_FOUND' };
  const ref = {
    ticket_id: Number(rawRef.ticket_id), order_id: Number(rawRef.order_id),
    race_day_id: Number(rawRef.race_day_id), seat_id: Number(rawRef.seat_id), stand_id: Number(rawRef.stand_id),
  };
  try {
    const value = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const ctx = await lockCreateContext(tdb, ref, input.actorId);
      const checked = await assertCreateInvariants(tdb, input, ref, ctx);
      const [inserted] = await queryRows<{ id: number; listed_at: Date | string }>(
        tdb,
        sql`
          INSERT INTO resale_listings (
            ticket_id, race_day_id, stand_id, seat_id, seller_order_id, seller_user_id,
            original_price_minor, ask_price_minor, currency, status, is_demo, listed_at
          ) VALUES (
            ${ref.ticket_id}, ${ref.race_day_id}, ${ref.stand_id}, ${ref.seat_id}, ${ref.order_id}, ${input.actorId},
            ${checked.originalPriceMinor}, ${input.askPriceMinor}, ${checked.currency}::currency,
            'listed'::resale_listing_status, ${checked.isDemo}, ${ctx.now.toISOString()}::timestamptz
          )
          RETURNING id, listed_at
        `,
      );
      return {
        id: Number(inserted!.id), ticketCode: code, originalPriceMinor: checked.originalPriceMinor,
        askPriceMinor: input.askPriceMinor, currency: checked.currency, status: 'listed' as const,
        listedAt: new Date(inserted!.listed_at),
      };
    });
    return { ok: true, value };
  } catch (err) {
    if (err instanceof CreateResaleRollback) return { ok: false, error: err.code };
    const pg = getPgConstraintError(err);
    if (pg.code === '23505' && pg.constraint === 'resale_listings_ticket_active_unique') return { ok: false, error: 'ALREADY_LISTED' };
    if (pg.code === '23514' && pg.constraint === 'resale_listings_price_cap') return { ok: false, error: 'PRICE_ABOVE_ORIGINAL' };
    throw err;
  }
}
