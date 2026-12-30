import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { truncatePendingHoldsForRaceDays } from '@/modules/booking';
import type { RaceAlertChangeInfo, RaceAlertEvent } from '@/modules/alerts';

export interface RaceDayAlertSnapshot {
  id: number;
  venueId: number;
  onDate: string;
  status: string;
  dateStatus: 'confirmed' | 'tentative';
  firstRaceAt: Date;
  version: number;
}

export interface RaceDayAfterRow {
  id: number;
  venueId: number;
  onDate: string;
  status: string;
  dateStatus: 'confirmed' | 'tentative';
  firstRaceAt: Date | string;
  version: number;
}

interface PendingFanout {
  event: RaceAlertEvent;
  raceDayId: number;
  version: number;
  changes?: RaceAlertChangeInfo;
}

export async function loadActiveLotteryDayIds(tx: Db, dayIds: readonly number[]): Promise<Set<number>> {
  if (dayIds.length === 0) return new Set();
  const idList = sql.join([...new Set(dayIds)].map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{ race_day_id: number }>(
    tx,
    sql`SELECT DISTINCT race_day_id FROM lotteries WHERE race_day_id IN (${idList}) AND status NOT IN ('completed', 'cancelled')`,
  );
  return new Set(rows.map((r) => Number(r.race_day_id)));
}

function collectPendingFanouts(
  beforeById: ReadonlyMap<number, RaceDayAlertSnapshot>,
  afterRows: readonly RaceDayAfterRow[],
  activeLotteryDays: ReadonlySet<number>,
): { pending: PendingFanout[]; shortenedDayIds: number[] } {
  const pending: PendingFanout[] = [];
  const shortenedDayIds: number[] = [];
  for (const row of afterRows) {
    const id = Number(row.id);
    if (row.status === 'finished' || row.status === 'cancelled') continue;
    const before = beforeById.get(id);
    const nextFirstRaceAt = new Date(row.firstRaceAt);
    const version = Number(row.version);
    if (!before) {
      if (row.status === 'on_sale' && !activeLotteryDays.has(id)) {
        pending.push({ event: 'on_sale', raceDayId: id, version });
      }
      if (row.dateStatus === 'confirmed') {
        pending.push({ event: 'date_confirmed', raceDayId: id, version, changes: { oldDateStatus: 'tentative', newDateStatus: 'confirmed' } });
      }
      continue;
    }
    if (before.status === 'finished' || before.status === 'cancelled') continue;
    const changes: RaceAlertChangeInfo = {
      oldDateStatus: before.dateStatus, newDateStatus: row.dateStatus,
      oldFirstRaceAt: before.firstRaceAt.toISOString(), newFirstRaceAt: nextFirstRaceAt.toISOString(),
    };
    if (before.dateStatus === 'tentative' && row.dateStatus === 'confirmed') {
      pending.push({ event: 'date_confirmed', raceDayId: id, version, changes });
    }
    if (before.firstRaceAt.getTime() !== nextFirstRaceAt.getTime()) {
      if (nextFirstRaceAt.getTime() < before.firstRaceAt.getTime()) shortenedDayIds.push(id);
      pending.push({ event: 'time_changed', raceDayId: id, version, changes });
    }
  }
  return { pending, shortenedDayIds };
}

async function batchInsertAlertFanouts(tx: Db, pending: readonly PendingFanout[]): Promise<void> {
  if (pending.length === 0) return;
  const candidateIds = [...new Set(pending.map((p) => p.raceDayId))];
  const idArray = sql`ARRAY[${sql.join(candidateIds.map((id) => sql`${id}::int`), sql`, `)}]::int[]`;
  const subscribedRows = await queryRows<{ race_day_id: number }>(
    tx,
    sql`
      SELECT DISTINCT ra.race_day_id FROM race_alerts ra
      WHERE ra.race_day_id = ANY(${idArray})
      UNION
      SELECT DISTINCT r.race_day_id FROM races r
      JOIN race_alerts ra ON ra.race_series_id = r.series_id
      WHERE r.race_day_id = ANY(${idArray})
    `,
  );
  if (subscribedRows.length === 0) return;
  const subscribed = new Set(subscribedRows.map((r) => Number(r.race_day_id)));
  const toEnqueue = pending.filter((p) => subscribed.has(p.raceDayId));
  if (toEnqueue.length === 0) return;
  const values = sql.join(
    toEnqueue.map((p) => {
      const payload = JSON.stringify({
        event: p.event, raceDayId: p.raceDayId, version: p.version,
        cursor: 0, changes: p.changes ?? null, dedupeSuffix: null, actorIsDemo: false,
      });
      const dedupeKey = `alert_fanout:${p.event}:${p.raceDayId}:v${p.version}`;
      return sql`('dispatch_race_alerts'::outbox_kind, ${payload}::jsonb, ${dedupeKey}::text)`;
    }),
    sql`, `,
  );
  await tx.execute(sql`
    INSERT INTO outbox (kind, payload, dedupe_key)
    VALUES ${values}
    ON CONFLICT (dedupe_key) DO NOTHING
  `);
}

export async function processRaceDayImportAlerts(
  tx: Db,
  beforeById: ReadonlyMap<number, RaceDayAlertSnapshot>,
  afterRows: readonly RaceDayAfterRow[],
): Promise<void> {
  if (afterRows.length === 0) return;
  const activeLotteryDays = await loadActiveLotteryDayIds(tx, afterRows.map((r) => Number(r.id)));
  const { pending, shortenedDayIds } = collectPendingFanouts(beforeById, afterRows, activeLotteryDays);
  await batchInsertAlertFanouts(tx, pending);
  if (shortenedDayIds.length > 0) await truncatePendingHoldsForRaceDays(tx, shortenedDayIds);
}
