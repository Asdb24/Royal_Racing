import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderItems, orders } from '@/db/schema';
import {
  readTaxRateBps,
  type Currency,
  type HeldOrder,
  type SeatType,
  type StandCode,
} from '@/modules/booking';
import { releaseLockedPendingOrder, type LockedOpenPayment, type ResaleReleaseInstruction } from '@/modules/booking/hold-tx';
import { generateOrderCode } from '@/modules/booking/order-code';
import type { ClaimWaitlistError, ClaimWaitlistOfferInput } from './types';

export class ClaimRollback extends Error {
  readonly payload: ClaimWaitlistError | 'PENDING_CONTEXT_CHANGED';
  constructor(payload: ClaimWaitlistError | 'PENDING_CONTEXT_CHANGED') {
    super('CLAIM_ROLLBACK');
    this.payload = payload;
  }
}

export interface PersistClaimInput {
  input: ClaimWaitlistOfferInput;
  raceDayId: number;
  standId: number;
  quantity: number;
  priceMinor: number;
  currency: Currency;
  expiresAt: Date;
  offerSeatIds: readonly number[];
  now: Date;
  userIsDemo: boolean;
  holdExtensions: number;
  pending: { id: number; expiresAt: Date; isDemo: boolean } | null;
  openPayments: readonly LockedOpenPayment[];
  lockedSeats: ReadonlyArray<{ id: number; standId: number; standCode: StandCode; row: string; number: number; type: SeatType }>;
  resaleRelease?: ResaleReleaseInstruction;
}

async function moveClaimsToOrder(
  tdb: Db,
  p: PersistClaimInput,
  orderId: number,
): Promise<void> {
  const seatList = sql.join(p.offerSeatIds.map((id) => sql`${id}::int`), sql`, `);
  const updatedClaims = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      UPDATE seat_claims
      SET order_id = ${orderId}, waitlist_entry_id = NULL, state = 'held', expires_at = ${p.expiresAt.toISOString()}::timestamptz
      WHERE race_day_id = ${p.raceDayId}
        AND seat_id IN (${seatList})
        AND waitlist_entry_id = ${p.input.entryId}
        AND state = 'waitlist_held'
      RETURNING seat_id
    `,
  );
  if (updatedClaims.length !== p.quantity) throw new ClaimRollback({ code: 'OFFER_EXPIRED' });
  await tdb.execute(
    sql`
      UPDATE waitlist_entries
      SET status = 'claimed'::waitlist_status, order_id = ${orderId}, resolved_at = ${p.now.toISOString()}::timestamptz
      WHERE id = ${p.input.entryId} AND status = 'offered'
    `,
  );
}

export async function persistClaimOrder(tdb: Db, p: PersistClaimInput): Promise<HeldOrder> {
  const totalMinor = p.priceMinor * p.quantity;
  const taxRateBps = await readTaxRateBps(tdb, p.currency);
  const code = generateOrderCode();
  await releaseLockedPendingOrder(tdb, p.pending, p.now, p.openPayments, { reason: 'claim_replace', resaleRelease: p.resaleRelease });
  const [created] = await tdb
    .insert(orders)
    .values({
      code,
      userId: p.input.userId,
      raceDayId: p.raceDayId,
      status: 'pending',
      currency: p.currency,
      totalMinor,
      addOnsMinor: 0,
      taxRateBps,
      locale: p.input.locale,
      expiresAt: p.expiresAt,
      extensions: p.holdExtensions,
      isDemo: p.userIsDemo,
      createdAt: p.now,
    })
    .returning({ id: orders.id });
  const orderId = created!.id;
  const seatMap = new Map(p.lockedSeats.map((s) => [s.id, s]));
  const items = p.offerSeatIds.map((seatId) => {
    const s = seatMap.get(seatId)!;
    return { seatId, standCode: s.standCode, row: s.row, number: s.number, priceMinor: p.priceMinor };
  });
  await tdb.insert(orderItems).values(
    items.map((it) => ({
      orderId, raceDayId: p.raceDayId, seatId: it.seatId,
      standId: p.standId, priceMinor: it.priceMinor, currency: p.currency,
    })),
  );
  await moveClaimsToOrder(tdb, p, orderId);
  return { orderId, code, expiresAt: p.expiresAt, totalMinor, currency: p.currency, items };
}