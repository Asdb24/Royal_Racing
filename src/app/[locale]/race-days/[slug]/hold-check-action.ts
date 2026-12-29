'use server';

import { headers } from 'next/headers';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db/client';
import { orders } from '@/db/schema';
import type { SerializedHeldOrder } from './actions';
import { readActiveHold } from './hold-bar-data';

const inputSchema = z.object({ orderId: z.int32().positive().nullable() });

export type ActiveHoldCheck =
  | { active: true; order: SerializedHeldOrder; serverTime: string }
  | { active: false; ranOut: boolean; serverTime: string };

/** A hold that was paid for or released did not run out, even though it is gone. */
async function didHoldRunOut(userId: string, orderId: number): Promise<boolean> {
  const [order] = await db()
    .select({ status: orders.status })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  return order?.status === 'pending' || order?.status === 'expired';
}

export async function checkActiveHoldAction(rawInput: unknown): Promise<ActiveHoldCheck> {
  const parsed = inputSchema.safeParse(rawInput);
  const orderId = parsed.success ? parsed.data.orderId : null;
  const { order, serverTime, viewerId } = await readActiveHold(await headers());
  if (order) return { active: true, order, serverTime };
  const ranOut = viewerId !== null && orderId !== null && (await didHoldRunOut(viewerId, orderId));
  return { active: false, ranOut, serverTime };
}
