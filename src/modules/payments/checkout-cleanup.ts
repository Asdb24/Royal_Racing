import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { payments } from '@/db/schema';
import { enqueue, sanitizeErrorMessage } from '@/modules/outbox';
import type { Gateway } from './events';
import { GatewayUnavailableError, isGatewayUnavailableError } from './gateway-errors';

export async function cleanupFailedCheckoutStart(
  db: Db,
  input: { gateway: Gateway; orderCode: string },
  paymentId: number,
  err: unknown,
): Promise<{ ok: false; error: 'GATEWAY_UNAVAILABLE' }> {
  const orphanRef = err instanceof GatewayUnavailableError ? err.orphanGatewayRef : undefined;
  try {
    await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      if (orphanRef) {
        await tdb.execute(sql`
          UPDATE payments
          SET status = 'expired',
              gateway_ref = CASE WHEN gateway_ref LIKE 'pending:%' THEN ${orphanRef} ELSE gateway_ref END
          WHERE id = ${paymentId} AND (status = 'open' OR gateway_ref LIKE 'pending:%')
        `);
        await enqueue(tdb, {
          kind: 'expire_payment',
          payload: { paymentId, gateway: input.gateway, gatewayRef: orphanRef },
          dedupeKey: `expire_payment:orphan:${paymentId}`,
        });
      } else {
        await tdb
          .update(payments)
          .set({ status: 'expired' })
          .where(sql`${payments.id} = ${paymentId} AND ${payments.status} = 'open'`);
      }
    });
  } catch (cleanupErr) {
    console.error(`startCheckout payment cleanup failed order=${input.orderCode}: ${sanitizeErrorMessage(cleanupErr)}`);
  }
  if (isGatewayUnavailableError(err)) {
    console.error(
      `startCheckout gateway unavailable gateway=${input.gateway} order=${input.orderCode}: ${sanitizeErrorMessage(err)}`,
    );
    return { ok: false, error: 'GATEWAY_UNAVAILABLE' };
  }
  throw err;
}

export async function recordOrphanedSession(
  db: Db,
  paymentId: number,
  gateway: Gateway,
  gatewayRef: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`
      UPDATE payments SET gateway_ref = ${gatewayRef}
      WHERE id = ${paymentId} AND gateway_ref LIKE 'pending:%'
    `);
    await enqueue(tdb, {
      kind: 'expire_payment',
      payload: { paymentId, gateway, gatewayRef },
      dedupeKey: `expire_payment:orphan:${paymentId}`,
    });
  });
}
