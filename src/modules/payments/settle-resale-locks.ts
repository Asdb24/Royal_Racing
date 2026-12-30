import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { TrackDirection } from '@/lib/stand-names';
import type { LockedRaceDay } from '@/modules/booking';
import { selectSettlingPayment, type SettlingPayment } from './settling-payment';
import type { Currency, Gateway, Locale } from './events';

export interface ResaleSettleRef {
  paymentId: number;
  orderId: number;
  raceDayId: number;
  buyerUserId: string | null;
  resaleListingId: number;
}

export interface ResaleSettleContext {
  ref: ResaleSettleRef;
  day: (LockedRaceDay & { onDate: string; direction: TrackDirection; venueNameEn: string; venueNameJa: string | null }) | null;
  buyerExists: boolean;
  buyerIsDemo: boolean;
  sellerExists: boolean;
  sellerIsDemo: boolean;
  orderB: { id: number; code: string; userId: string | null; status: string; currency: Currency; totalMinor: number; expiresAt: Date; locale: Locale; isDemo: boolean };
  orderS: { id: number; userId: string | null; status: string; currency: Currency; totalMinor: number; isDemo: boolean };
  settlingS: SettlingPayment | null;
  targetPayment: { id: number; status: 'open' | 'succeeded' | 'declined' | 'expired' };
  hasOtherOpenPayment: boolean;
  seatInfo: { standCode: 'bend' | 'main' | 'finish' | 'standing'; standKind: 'reserved' | 'general'; row: string; number: number };
  ticketOld: { id: number; status: string; holderId: string | null; priceMinor: number } | null;
  hasOtherRemainingOnSeller: boolean;
  hasActiveAddOnsOnSeller: boolean;
  hasActivePendingTransfer: boolean;
  listing: {
    id: number; ticketId: number; raceDayId: number; standId: number; seatId: number;
    sellerOrderId: number; sellerUserId: string | null; askPriceMinor: number; currency: Currency;
    status: string; heldByOrderId: number | null; holdExpiresAt: Date | null; isDemo: boolean;
  };
  now: Date;
}

async function lockDayUsersOrdersPayments(tdb: Db, ref: ResaleSettleRef, sellerOrderId: number, sellerUserId: string | null) {
  const [dayRow] = await queryRows<{
    status: LockedRaceDay['status']; first_race_at: Date | string; on_date: string;
    direction: TrackDirection; venue_name_en: string; venue_name_ja: string | null;
  }>(tdb, sql`
    SELECT rd.status, rd.first_race_at, rd.on_date::text AS on_date, v.direction, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja
    FROM race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id = ${ref.raceDayId} FOR SHARE OF rd
  `);
  const userIds = [...new Set([sellerUserId, ref.buyerUserId].filter((id): id is string => Boolean(id)))].sort();
  const userRows = userIds.length > 0
    ? await queryRows<{ id: string; is_demo: boolean }>(tdb, sql`SELECT id, is_demo FROM users WHERE id = ANY(${sql.param(userIds)}::text[]) ORDER BY id ASC FOR UPDATE`)
    : [];
  const orderIds = [...new Set([sellerOrderId, ref.orderId])].sort((a, b) => a - b);
  const orderRows = await queryRows<{
    id: number; code: string; user_id: string | null; status: string;
    currency: Currency; total_minor: number; expires_at: Date | string; locale: Locale; is_demo: boolean;
  }>(tdb, sql`SELECT id, code, user_id, status, currency, total_minor, expires_at, locale, is_demo FROM orders WHERE id = ANY(${sql.param(orderIds)}::int[]) ORDER BY id ASC FOR UPDATE`);
  const payRows = await queryRows<{ id: number; order_id: number; status: 'open' | 'succeeded' | 'declined' | 'expired'; gateway: Gateway }>(
    tdb, sql`SELECT id, order_id, status, gateway FROM payments WHERE order_id = ANY(${sql.param(orderIds)}::int[]) ORDER BY id ASC FOR UPDATE`,
  );
  return { dayRow, userRows, orderRows, payRows };
}

async function lockSeatTicketsTransfersListing(tdb: Db, ref: ResaleSettleRef, sellerOrderId: number, ticketId: number, seatId: number) {
  const [seatRow] = await queryRows<{ stand_code: 'bend' | 'main' | 'finish' | 'standing'; stand_kind: 'reserved' | 'general'; row: string; number: number }>(
    tdb, sql`SELECT st.code AS stand_code, st.kind AS stand_kind, s.row, s.number FROM seats s JOIN stands st ON st.id = s.stand_id WHERE s.id = ${seatId} FOR NO KEY UPDATE OF s`,
  );
  await tdb.execute(sql`SELECT 1 FROM seat_claims WHERE race_day_id = ${ref.raceDayId} AND seat_id = ${seatId} FOR UPDATE`);
  const sellerTickets = await queryRows<{ id: number; status: string; holder_id: string | null; price_minor: number }>(
    tdb, sql`SELECT t.id, t.status, t.holder_id, oi.price_minor FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id WHERE t.order_id = ${sellerOrderId} ORDER BY t.id ASC FOR UPDATE OF t`,
  );
  const transferRows = await queryRows<{ id: number; expires_at: Date | string }>(
    tdb, sql`SELECT id, expires_at FROM ticket_transfers WHERE ticket_id = ${ticketId} AND status = 'pending' ORDER BY id ASC FOR SHARE`,
  );
  const [rl] = await queryRows<{
    id: number; ticket_id: number; race_day_id: number; stand_id: number; seat_id: number;
    seller_order_id: number; seller_user_id: string | null; ask_price_minor: number; currency: Currency;
    status: string; held_by_order_id: number | null; hold_expires_at: Date | string | null; is_demo: boolean;
  }>(tdb, sql`SELECT id, ticket_id, race_day_id, stand_id, seat_id, seller_order_id, seller_user_id, ask_price_minor, currency, status, held_by_order_id, hold_expires_at, is_demo FROM resale_listings WHERE id = ${ref.resaleListingId} FOR UPDATE`);
  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return { seatRow, sellerTickets, transferRows, rl, now: new Date(clockRow!.now) };
}

function buildContext(
  ref: ResaleSettleRef,
  head: Awaited<ReturnType<typeof lockDayUsersOrdersPayments>>,
  tail: Awaited<ReturnType<typeof lockSeatTicketsTransfersListing>>,
  orderBRow: Awaited<ReturnType<typeof lockDayUsersOrdersPayments>>['orderRows'][number],
  orderSRow: Awaited<ReturnType<typeof lockDayUsersOrdersPayments>>['orderRows'][number],
  targetPayment: Awaited<ReturnType<typeof lockDayUsersOrdersPayments>>['payRows'][number],
  settlingS: SettlingPayment | null,
  hasActiveAddOns: boolean,
): ResaleSettleContext {
  const rl = tail.rl!;
  const buyerRow = ref.buyerUserId ? head.userRows.find((u) => u.id === ref.buyerUserId) : undefined;
  const sellerRow = rl.seller_user_id ? head.userRows.find((u) => u.id === rl.seller_user_id) : undefined;
  const oldTicket = tail.sellerTickets.find((t) => Number(t.id) === Number(rl.ticket_id));
  return {
    ref,
    day: head.dayRow ? { status: head.dayRow.status, firstRaceAt: new Date(head.dayRow.first_race_at), onDate: head.dayRow.on_date, direction: head.dayRow.direction, venueNameEn: head.dayRow.venue_name_en, venueNameJa: head.dayRow.venue_name_ja } : null,
    buyerExists: Boolean(buyerRow), buyerIsDemo: Boolean(buyerRow?.is_demo),
    sellerExists: Boolean(sellerRow), sellerIsDemo: Boolean(sellerRow?.is_demo),
    orderB: { id: Number(orderBRow.id), code: orderBRow.code, userId: orderBRow.user_id, status: orderBRow.status, currency: orderBRow.currency, totalMinor: Number(orderBRow.total_minor), expiresAt: new Date(orderBRow.expires_at), locale: orderBRow.locale, isDemo: Boolean(orderBRow.is_demo) },
    orderS: { id: Number(orderSRow.id), userId: orderSRow.user_id, status: orderSRow.status, currency: orderSRow.currency, totalMinor: Number(orderSRow.total_minor), isDemo: Boolean(orderSRow.is_demo) },
    settlingS,
    targetPayment: { id: Number(targetPayment.id), status: targetPayment.status },
    hasOtherOpenPayment: head.payRows.some((p) => Number(p.order_id) === ref.orderId && Number(p.id) !== ref.paymentId && p.status === 'open'),
    seatInfo: { standCode: tail.seatRow!.stand_code, standKind: tail.seatRow!.stand_kind, row: tail.seatRow!.row, number: Number(tail.seatRow!.number) },
    ticketOld: oldTicket ? { id: Number(oldTicket.id), status: oldTicket.status, holderId: oldTicket.holder_id, priceMinor: Number(oldTicket.price_minor) } : null,
    hasOtherRemainingOnSeller: tail.sellerTickets.some((t) => Number(t.id) !== Number(rl.ticket_id) && (t.status === 'valid' || t.status === 'used')),
    hasActiveAddOnsOnSeller: hasActiveAddOns,
    hasActivePendingTransfer: tail.transferRows.some((tr) => new Date(tr.expires_at).getTime() > tail.now.getTime()),
    listing: { id: Number(rl.id), ticketId: Number(rl.ticket_id), raceDayId: Number(rl.race_day_id), standId: Number(rl.stand_id), seatId: Number(rl.seat_id), sellerOrderId: Number(rl.seller_order_id), sellerUserId: rl.seller_user_id, askPriceMinor: Number(rl.ask_price_minor), currency: rl.currency, status: rl.status, heldByOrderId: rl.held_by_order_id === null ? null : Number(rl.held_by_order_id), holdExpiresAt: rl.hold_expires_at ? new Date(rl.hold_expires_at) : null, isDemo: Boolean(rl.is_demo) },
    now: tail.now,
  };
}

export async function acquireResaleSettleLocks(tdb: Db, ref: ResaleSettleRef): Promise<ResaleSettleContext | null> {
  const [pre] = await queryRows<{ seller_order_id: number; seller_user_id: string | null; ticket_id: number; seat_id: number }>(
    tdb, sql`SELECT seller_order_id, seller_user_id, ticket_id, seat_id FROM resale_listings WHERE id = ${ref.resaleListingId}`,
  );
  if (!pre) return null;
  const sellerOrderId = Number(pre.seller_order_id);
  // Canonical lock order: 1 race_days -> 5 users -> 6 orders -> 7 payments -> 9 seats -> 10 seat_claims -> 11 tickets -> 12 ticket_transfers -> 13 resale_listings
  const head = await lockDayUsersOrdersPayments(tdb, ref, sellerOrderId, pre.seller_user_id);
  const orderBRow = head.orderRows.find((o) => Number(o.id) === ref.orderId);
  const orderSRow = head.orderRows.find((o) => Number(o.id) === sellerOrderId);
  const targetPayment = head.payRows.find((p) => Number(p.id) === ref.paymentId);
  if (!orderBRow || !orderSRow || !targetPayment) return null;
  // Read/select settling payment right after step 7 (payments), before locking steps 9..13.
  const settlingS = await selectSettlingPayment(tdb, { id: Number(orderSRow.id), currency: orderSRow.currency, totalMinor: Number(orderSRow.total_minor) });
  const tail = await lockSeatTicketsTransfersListing(tdb, ref, sellerOrderId, Number(pre.ticket_id), Number(pre.seat_id));
  if (!tail.rl || !tail.seatRow) return null;
  const [addOnRow] = await queryRows<{ has_active: boolean }>(tdb, sql`SELECT EXISTS (SELECT 1 FROM order_add_ons WHERE order_id = ${sellerOrderId} AND cancelled_at IS NULL) AS has_active`);
  return buildContext(ref, head, tail, orderBRow, orderSRow, targetPayment, settlingS, Boolean(addOnRow?.has_active));
}
