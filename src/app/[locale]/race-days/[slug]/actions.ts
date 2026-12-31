'use server';

import { MAX_PG_INT4 } from '@/db/int4';
import { headers } from 'next/headers';
import { z } from 'zod';
import { db } from '@/db/client';
import {
  BOOKING_LIMIT_BOUNDS,
  extendHold,
  findBestSeats,
  holdGeneral,
  holdSeats,
  releaseOrder,
  type HeldOrder,
  type HoldError,
} from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import { readServerTimeIso, serializeHeldOrder } from './serialize-hold';

const positiveInt4 = z.number().int().min(1).max(MAX_PG_INT4);
const nonNegInt4 = z.number().int().min(0).max(MAX_PG_INT4);
const localeSchema = z.enum(['en', 'ja', 'vi']);
const standCodeSchema = z.enum(['bend', 'main', 'finish', 'standing']);

const MAX_TICKETS_CAP = BOOKING_LIMIT_BOUNDS.ticketsPerDay.max;

const holdSeatsSchema = z.object({
  raceDayId: positiveInt4,
  seatIds: z.array(positiveInt4).min(1).max(MAX_TICKETS_CAP).refine((arr) => new Set(arr).size === arr.length),
  locale: localeSchema,
});

const holdGeneralSchema = z.object({
  raceDayId: positiveInt4,
  standId: positiveInt4,
  count: z.number().int().min(1).max(MAX_TICKETS_CAP),
  locale: localeSchema,
});

const holdBestSchema = z.object({
  raceDayId: positiveInt4,
  count: z.number().int().min(1).max(MAX_TICKETS_CAP),
  maxPriceMinor: nonNegInt4.optional(),
  standCode: standCodeSchema.optional(),
  wheelchair: z.boolean().optional(),
  locale: localeSchema,
});

const orderIdSchema = z.object({ orderId: positiveInt4 });

export interface SerializedHeldOrder {
  orderId: number;
  code: string;
  expiresAt: string;
  totalMinor: number;
  currency: 'USD' | 'JPY';
  raceDaySlug: string;
  extensionsLeft: number;
  holdDurationSeconds: number;
  items: HeldOrder['items'];
}

export type HoldActionResult =
  | { ok: true; order: SerializedHeldOrder; serverTime: string }
  | { ok: false; error: HoldError | { code: 'UNAUTHENTICATED' | 'NO_CONTIGUOUS_SEATS' } };

export type ExtendActionResult =
  | { ok: true; order: SerializedHeldOrder; serverTime: string }
  | { ok: false; error: 'UNAUTHENTICATED' | 'NOT_FOUND' | 'EXPIRED' | 'NO_EXTENSIONS_LEFT' | 'BALLOT_ACTIVE' | 'INVALID_INPUT' };

export type ReleaseActionResult =
  | { ok: true; serverTime: string }
  | { ok: false; error: 'UNAUTHENTICATED' | 'NOT_FOUND' | 'INVALID_INPUT' };

async function serializeOrder(
  database: ReturnType<typeof db>,
  order: HeldOrder,
): Promise<{ order: SerializedHeldOrder; serverTime: string }> {
  return serializeHeldOrder(database, order);
}

export async function holdSeatsAction(rawInput: unknown): Promise<HoldActionResult> {
  const parsed = holdSeatsSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  const result = await holdSeats(database, {
    userId: viewer.id,
    raceDayId: parsed.data.raceDayId,
    seatIds: parsed.data.seatIds,
    locale: parsed.data.locale,
  });
  if (!result.ok) return { ok: false, error: result.error };
  const serialized = await serializeOrder(database, result.value);
  return { ok: true, ...serialized };
}

export async function holdGeneralAction(rawInput: unknown): Promise<HoldActionResult> {
  const parsed = holdGeneralSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  const result = await holdGeneral(database, {
    userId: viewer.id,
    raceDayId: parsed.data.raceDayId,
    standId: parsed.data.standId,
    count: parsed.data.count,
    locale: parsed.data.locale,
  });
  if (!result.ok) return { ok: false, error: result.error };
  const serialized = await serializeOrder(database, result.value);
  return { ok: true, ...serialized };
}

export async function holdBestSeatsAction(rawInput: unknown): Promise<HoldActionResult> {
  const parsed = holdBestSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  let lastError: HoldError = { code: 'INVALID_SELECTION' };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const picked = await findBestSeats(database, {
      raceDayId: parsed.data.raceDayId,
      count: parsed.data.count,
      maxPriceMinor: parsed.data.maxPriceMinor,
      standCode: parsed.data.standCode,
      wheelchair: parsed.data.wheelchair,
      viewerIsDemo: viewer.isDemo === true,
    });
    if (!picked || picked.length === 0) {
      return { ok: false, error: { code: 'NO_CONTIGUOUS_SEATS' } };
    }
    const result = await holdSeats(database, {
      userId: viewer.id,
      raceDayId: parsed.data.raceDayId,
      seatIds: picked,
      locale: parsed.data.locale,
    });
    if (result.ok) {
      const serialized = await serializeOrder(database, result.value);
      return { ok: true, ...serialized };
    }
    lastError = result.error;
    if (result.error.code !== 'SEATS_TAKEN') {
      return { ok: false, error: result.error };
    }
  }
  return { ok: false, error: lastError };
}

export async function extendHoldAction(rawInput: unknown): Promise<ExtendActionResult> {
  const parsed = orderIdSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: 'INVALID_INPUT' };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const result = await extendHold(database, { userId: viewer.id, orderId: parsed.data.orderId });
  if (!result.ok) return { ok: false, error: result.error };
  const serialized = await serializeOrder(database, result.value);
  return { ok: true, ...serialized };
}

export async function releaseHoldAction(rawInput: unknown): Promise<ReleaseActionResult> {
  const parsed = orderIdSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: 'INVALID_INPUT' };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const result = await releaseOrder(database, { userId: viewer.id, orderId: parsed.data.orderId });
  if (!result.ok) return { ok: false, error: result.error };
  const serverTime = await readServerTimeIso(database);
  return { ok: true, serverTime };
}
