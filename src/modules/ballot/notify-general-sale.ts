import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getLimits } from '@/modules/booking';
import type { OnGeneralSaleOpenedHook } from './types';

export async function notifyGeneralSaleIfOpen(
  tdb: Db,
  day: { status: string; first_race_at: Date | string } | undefined,
  raceDayId: number,
  lotteryId: number,
  actorIsDemo: boolean,
  now: Date,
  onGeneralSaleOpened?: OnGeneralSaleOpenedHook,
): Promise<void> {
  if (!day || day.status !== 'on_sale') return;
  const limits = await getLimits(tdb);
  const cutoffMs = new Date(day.first_race_at).getTime() - limits.salesCloseMinutes * 60_000;
  if (cutoffMs <= now.getTime()) return;
  const nowIso = now.toISOString();
  const [freeRow] = await queryRows<{ c: number }>(
    tdb,
    sql`
      SELECT count(s.id)::int AS c FROM race_day_stands rds
      JOIN seats s ON s.stand_id = rds.stand_id
      LEFT JOIN seat_claims sc ON sc.race_day_id = rds.race_day_id AND sc.seat_id = s.id
      WHERE rds.race_day_id = ${raceDayId}
        AND (sc.seat_id IS NULL OR (sc.state = 'held' AND sc.expires_at <= ${nowIso}::timestamptz))
    `,
  );
  if (Number(freeRow?.c ?? 0) === 0) return;
  const [updated] = await queryRows<{ version: number }>(
    tdb,
    sql`UPDATE race_days SET version = version + 1 WHERE id = ${raceDayId} RETURNING version`,
  );
  if (updated && onGeneralSaleOpened) {
    await onGeneralSaleOpened(tdb, {
      raceDayId,
      version: Number(updated.version),
      dedupeSuffix: `ballot_done_${lotteryId}`,
      actorIsDemo,
    });
  }
}
