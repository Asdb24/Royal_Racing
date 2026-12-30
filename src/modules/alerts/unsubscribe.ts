import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { Result } from '@/modules/identity';
import { verifyAlertUnsubToken } from './token';
import type { UnsubscribePreview } from './types';

export async function previewAlertByToken(
  db: Db,
  token: string,
  authSecret: string,
): Promise<Result<UnsubscribePreview, 'INVALID_TOKEN'>> {
  const verified = verifyAlertUnsubToken(token, authSecret);
  if (!verified) return { ok: false, error: 'INVALID_TOKEN' };
  const [row] = await queryRows<{
    race_day_id: number | null; on_date: string | null;
    venue_name_en: string | null; venue_name_ja: string | null;
    series_name_en: string | null; series_name_ja: string | null;
  }>(
    db,
    sql`
      SELECT
        ra.race_day_id, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        rs.name_en AS series_name_en, rs.name_ja AS series_name_ja
      FROM race_alerts ra
      LEFT JOIN race_days rd ON rd.id = ra.race_day_id
      LEFT JOIN venues v ON v.id = rd.venue_id
      LEFT JOIN race_series rs ON rs.id = ra.race_series_id
      WHERE ra.id = ${verified.alertId} AND ra.user_id = ${verified.userId}
      LIMIT 1
    `,
  );
  if (!row) {
    return {
      ok: true,
      value: {
        status: 'already_removed', alertId: verified.alertId, targetKind: null,
        onDate: null, venueNameEn: null, venueNameJa: null, seriesNameEn: null, seriesNameJa: null,
      },
    };
  }
  return {
    ok: true,
    value: {
      status: 'active', alertId: verified.alertId,
      targetKind: row.race_day_id !== null ? 'race_day' : 'race_series',
      onDate: row.on_date, venueNameEn: row.venue_name_en, venueNameJa: row.venue_name_ja,
      seriesNameEn: row.series_name_en, seriesNameJa: row.series_name_ja,
    },
  };
}

export async function unsubscribeByToken(
  db: Db,
  token: string,
  authSecret: string,
): Promise<Result<{ alertId: number }, 'INVALID_TOKEN'>> {
  const verified = verifyAlertUnsubToken(token, authSecret);
  if (!verified) return { ok: false, error: 'INVALID_TOKEN' };
  await db.execute(sql`DELETE FROM race_alerts WHERE id = ${verified.alertId} AND user_id = ${verified.userId}`);
  return { ok: true, value: { alertId: verified.alertId } };
}
