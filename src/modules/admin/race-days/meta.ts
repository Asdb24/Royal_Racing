import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { raceDays, venues } from '@/db/schema';
import { requireActor } from '@/modules/access';
import type { Result, Viewer } from '@/modules/identity';
import type { Currency } from '../types';

export async function getAdminRaceDayCurrency(
  db: Db,
  actor: Viewer | null,
  raceDayId: number,
): Promise<Result<Currency | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (!isPgId(raceDayId)) {
    return { ok: true, value: null };
  }
  const [row] = await db
    .select({ currency: venues.currency })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(raceDays.id, raceDayId));
  return { ok: true, value: row ? (row.currency as Currency) : null };
}

export async function getAdminRaceDayTimezone(
  db: Db,
  actor: Viewer | null,
  raceDayId: number,
): Promise<Result<string | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (!isPgId(raceDayId)) {
    return { ok: true, value: null };
  }
  const [row] = await db
    .select({ timezone: venues.timezone })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(raceDays.id, raceDayId));
  return { ok: true, value: row ? row.timezone : null };
}
