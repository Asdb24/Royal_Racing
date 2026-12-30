import type { Db } from '@/db/client';
import { consumeQuota } from '@/modules/identity';

export const TRANSFER_RATE_LIMIT_MAX = 10;
export const TRANSFER_RATE_LIMIT_WINDOW_MS = 3_600_000;

/**
 * Consumes one transfer-invite slot for the user on the provided connection.
 * Call this outside the business transaction so business rejections still count.
 */
export async function consumeTransferRateLimit(db: Db, userId: string): Promise<boolean> {
  const count = await consumeQuota(db, `transfer-rl:${userId}`, TRANSFER_RATE_LIMIT_WINDOW_MS);
  return count <= TRANSFER_RATE_LIMIT_MAX;
}
