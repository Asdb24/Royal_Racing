import { and, eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { orders, payments, raceDays, venues } from '@/db/schema';
import type { Currency } from '@/modules/payments';

export interface SimulatorSessionData {
  paymentId: number;
  gatewayRef: string;
  paymentStatus: 'open' | 'succeeded' | 'declined' | 'expired';
  amountMinor: number;
  currency: Currency;
  orderId: number;
  orderCode: string;
  orderStatus: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  venueNameEn: string;
  venueNameJa: string | null;
  onDate: string;
}

export async function loadSimulatorSession(
  userId: string,
  gatewayRef: string,
): Promise<SimulatorSessionData | null> {
  const [row] = await db()
    .select({
      paymentId: payments.id,
      gatewayRef: payments.gatewayRef,
      paymentStatus: payments.status,
      amountMinor: payments.amountMinor,
      currency: payments.currency,
      orderId: orders.id,
      orderCode: orders.code,
      orderStatus: orders.status,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      onDate: raceDays.onDate,
    })
    .from(payments)
    .innerJoin(orders, eq(payments.orderId, orders.id))
    .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(
      and(
        eq(payments.gateway, 'simulator'),
        eq(payments.gatewayRef, gatewayRef),
        eq(orders.userId, userId),
      ),
    );
  return row ?? null;
}
