'use server';

import { eq, sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db, queryRows } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { orders, raceDays } from '@/db/schema';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import {
  holdBallotGeneral,
  holdBallotSeats,
  type BallotHoldError,
} from '@/modules/ballot';
import { BOOKING_LIMIT_BOUNDS, getLimits, type HeldOrder } from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import type { SerializedHeldOrder } from './actions';

const positiveInt4 = z.number().int().min(1).max(MAX_PG_INT4);
const localeSchema = z.enum(['en', 'ja', 'vi']);
const MAX_TICKETS_CAP = BOOKING_LIMIT_BOUNDS.ticketsPerDay.max;

const holdBallotSeatsSchema = z.object({
  seatIds: z
    .array(positiveInt4)
    .min(1)
    .max(MAX_TICKETS_CAP)
    .refine((arr) => new Set(arr).size === arr.length),
  locale: localeSchema,
});

const holdBallotGeneralSchema = z.object({
  standId: positiveInt4,
  count: z.number().int().min(1).max(MAX_TICKETS_CAP),
  locale: localeSchema,
});

export type BallotHoldActionResult =
  | { ok: true; order: SerializedHeldOrder; serverTime: string }
  | { ok: false; error: BallotHoldError | { code: 'UNAUTHENTICATED' } };

function parseLocale(raw: FormDataEntryValue | null): Locale {
  return raw === 'ja' || raw === 'vi' ? raw : 'en';
}

function parseStand(raw: FormDataEntryValue | null): string {
  const str = typeof raw === 'string' ? raw : 'main';
  return str === 'bend' || str === 'main' || str === 'finish' || str === 'standing' ? str : 'main';
}

function parsePositiveInt(raw: FormDataEntryValue | null): number {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(str)) return Number.NaN;
  return Number.parseInt(str, 10);
}

async function serializeBallotOrder(
  database: ReturnType<typeof db>,
  order: HeldOrder,
): Promise<{ order: SerializedHeldOrder; serverTime: string }> {
  const [meta] = await database
    .select({ extensions: orders.extensions, raceDaySlug: raceDays.slug })
    .from(orders)
    .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .where(eq(orders.id, order.orderId));
  const [limits, rows] = await Promise.all([
    getLimits(database),
    queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`),
  ]);
  return {
    serverTime: new Date(rows[0]!.now).toISOString(),
    order: {
      orderId: order.orderId,
      code: order.code,
      expiresAt: order.expiresAt.toISOString(),
      totalMinor: order.totalMinor,
      currency: order.currency,
      raceDaySlug: meta?.raceDaySlug ?? '',
      extensionsLeft: Math.max(0, limits.holdExtensions - (meta?.extensions ?? 0)),
      holdDurationSeconds: Math.max(60, limits.holdMinutes * 60),
      items: order.items,
    },
  };
}

/** The page binds the entry first, so the browser only sends the seats. The entry's owner is checked again below. */
export async function holdBallotSeatsAction(entryId: unknown, rawInput: unknown): Promise<BallotHoldActionResult> {
  const entry = positiveInt4.safeParse(entryId);
  const parsed = holdBallotSeatsSchema.safeParse(rawInput);
  if (!entry.success || !parsed.success) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  const result = await holdBallotSeats(database, {
    userId: viewer.id,
    entryId: entry.data,
    seatIds: parsed.data.seatIds,
    locale: parsed.data.locale,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, ...(await serializeBallotOrder(database, result.value)) };
}

export async function holdBallotGeneralAction(entryId: unknown, rawInput: unknown): Promise<BallotHoldActionResult> {
  const entry = positiveInt4.safeParse(entryId);
  const parsed = holdBallotGeneralSchema.safeParse(rawInput);
  if (!entry.success || !parsed.success) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  const result = await holdBallotGeneral(database, {
    userId: viewer.id,
    entryId: entry.data,
    standId: parsed.data.standId,
    count: parsed.data.count,
    locale: parsed.data.locale,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, ...(await serializeBallotOrder(database, result.value)) };
}

export async function holdBallotSeatsFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const stand = parseStand(formData.get('stand'));
  const entryId = parsePositiveInt(formData.get('entryId'));
  const seatIds = formData
    .getAll('seatId')
    .map((v) => parsePositiveInt(v))
    .filter((n) => Number.isInteger(n) && n >= 1);

  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const returnPath = `${baseDayPath}?stand=${stand}${seatIds.length > 0 ? `&seats=${seatIds.join(',')}` : ''}`;
  const result = await holdBallotSeatsAction(entryId, { seatIds, locale });
  if (result.ok) {
    redirect(localizedPath(locale, `/checkout/${result.order.code}`));
  }
  if (result.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(returnPath)}`);
  }
  if (result.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  const extra =
    result.error.code === 'SEATS_TAKEN' ? `&taken=${result.error.seatIds.join(',')}` : '';
  redirect(`${baseDayPath}?stand=${stand}&holdError=${result.error.code}${extra}`);
}

export async function holdBallotGeneralFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const entryId = parsePositiveInt(formData.get('entryId'));
  const standId = parsePositiveInt(formData.get('standId'));
  const count = parsePositiveInt(formData.get('count'));

  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const returnPath = `${baseDayPath}?stand=standing`;
  const result = await holdBallotGeneralAction(entryId, { standId, count, locale });
  if (result.ok) {
    redirect(localizedPath(locale, `/checkout/${result.order.code}`));
  }
  if (result.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(returnPath)}`);
  }
  if (result.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  redirect(`${baseDayPath}?stand=standing&holdError=${result.error.code}`);
}
