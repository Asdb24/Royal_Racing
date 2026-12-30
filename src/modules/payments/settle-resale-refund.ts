import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { refunds } from '@/db/schema';
import { standDisplayName } from '@/lib/stand-names';
import { evaluateRaceDayOpen, type BookingLimits } from '@/modules/booking';
import { issueAdjustment, loadPrimaryRaceName, type LocalizedText } from '@/modules/invoicing';
import { enqueue } from '@/modules/outbox';
import type { ResaleSettleContext } from './settle-resale-locks';

export async function releaseListingIfHeldByBuyer(
  tdb: Db,
  ctx: ResaleSettleContext,
  limits: BookingLimits,
): Promise<void> {
  const { listing, orderB, day, ticketOld, now } = ctx;
  if (listing.status !== 'held' || listing.heldByOrderId !== orderB.id) return;
  const open = evaluateRaceDayOpen(day, now, limits) === 'OPEN';
  const ticketValid = Boolean(ticketOld && ticketOld.status === 'valid' && listing.sellerUserId && ticketOld.holderId === listing.sellerUserId);
  if (open && ticketValid && !ctx.hasActivePendingTransfer) {
    await tdb.execute(sql`
      UPDATE resale_listings
      SET status = 'listed'::resale_listing_status, held_by_order_id = NULL, hold_expires_at = NULL
      WHERE id = ${listing.id} AND status = 'held' AND held_by_order_id = ${orderB.id}
    `);
    return;
  }
  const nextStatus = day?.status === 'cancelled' || !ticketValid || ctx.hasActivePendingTransfer ? 'cancelled_by_system' : 'expired';
  await tdb.execute(sql`
    UPDATE resale_listings
    SET status = ${nextStatus}::resale_listing_status,
        held_by_order_id = NULL, hold_expires_at = NULL,
        resolved_at = ${now.toISOString()}::timestamptz
    WHERE id = ${listing.id} AND status = 'held' AND held_by_order_id = ${orderB.id}
  `);
}

export async function issueSellerResaleRefundAndMail(
  tdb: Db,
  ctx: ResaleSettleContext,
  buyerInvoiceId: number,
): Promise<void> {
  const { listing, orderB, orderS, settlingS, day, now } = ctx;
  const [refundRow] = await tdb.insert(refunds).values({
    paymentId: settlingS!.id, orderId: orderS.id, amountMinor: listing.askPriceMinor,
    reason: 'resale', note: `Ticket sold on resale marketplace (listing #${listing.id}).`,
    key: `resale:${listing.id}`, status: 'queued', attempt: 1,
  }).returning({ id: refunds.id });
  const refundId = refundRow!.id;
  const nextSellerStatus = ctx.hasOtherRemainingOnSeller || ctx.hasActiveAddOnsOnSeller ? 'partially_refunded' : 'refunded';
  await tdb.execute(sql`UPDATE orders SET status = ${nextSellerStatus}::order_status WHERE id = ${orderS.id}`);

  const venueName: LocalizedText = { en: day!.venueNameEn, ja: day!.venueNameJa ?? day!.venueNameEn, vi: day!.venueNameEn };
  const raceName = await loadPrimaryRaceName(tdb, listing.raceDayId, venueName);
  const adjustment = await issueAdjustment(tdb, refundId, {
    reason: {
      en: 'Refund for ticket sold on Royal Racing resale.',
      ja: 'Royal Racing リセール成立による返金。',
      vi: 'Hoàn tiền do bán vé trên Chợ vé Royal Racing.',
    },
    lines: [{
      kind: 'ticket', raceName, venueName,
      standName: standDisplayName(ctx.seatInfo.standCode, day!.direction),
      raceDate: day!.onDate,
      seatLabels: ctx.seatInfo.standKind === 'reserved' ? [`${ctx.seatInfo.row}${ctx.seatInfo.number}`] : [],
      unitMinor: -listing.askPriceMinor, quantity: 1, totalMinor: -listing.askPriceMinor,
    }],
    amountMinor: listing.askPriceMinor, paymentStatus: nextSellerStatus, issuedAt: now,
  });
  await enqueue(tdb, { kind: 'send_refund', payload: { refundId, attempt: 1 }, dedupeKey: `send_refund:${refundId}:1` });
  await enqueue(tdb, { kind: 'order_paid_mail', payload: { orderId: orderB.id, invoiceId: buyerInvoiceId }, dedupeKey: `order_paid_mail:${orderB.id}` });
  if (ctx.sellerExists) {
    await enqueue(tdb, {
      kind: 'resale_sold_mail',
      payload: { listingId: listing.id, adjustmentId: adjustment.id },
      dedupeKey: `resale_sold_mail:${listing.id}`,
    });
  }
}
