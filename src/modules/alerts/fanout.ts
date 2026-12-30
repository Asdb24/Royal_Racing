import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { enqueue } from '@/modules/outbox';
import type {
  DispatchRaceAlertsResult,
  EnqueueRaceAlertFanoutInput,
  RaceAlertChangeInfo,
  RaceAlertEvent,
} from './types';

const BATCH_SIZE = 100;
const SUFFIX_RE = /^[a-z0-9_-]{1,64}$/;

const ALERT_FLAG_COLUMN: Record<RaceAlertEvent, SQL> = {
  on_sale: sql`ra.notify_on_sale`,
  date_confirmed: sql`ra.notify_date_confirmed`,
  time_changed: sql`ra.notify_time_changed`,
};

function isAlertEvent(raw: unknown): raw is RaceAlertEvent {
  return raw === 'on_sale' || raw === 'date_confirmed' || raw === 'time_changed';
}

export function alertFlagColumnSql(event: RaceAlertEvent): SQL {
  return ALERT_FLAG_COLUMN[event];
}

export async function enqueueRaceAlertFanout(
  tdb: Db,
  input: EnqueueRaceAlertFanoutInput,
): Promise<void> {
  if (input.dedupeSuffix && !SUFFIX_RE.test(input.dedupeSuffix)) {
    throw new Error(`Invalid race alert dedupeSuffix: ${input.dedupeSuffix}`);
  }
  const suffix = input.dedupeSuffix ? `:${input.dedupeSuffix}` : '';
  const actorIsDemo = Boolean(input.actorIsDemo);
  const demoTag = actorIsDemo ? ':demo' : '';
  await enqueue(tdb, {
    kind: 'dispatch_race_alerts',
    payload: {
      event: input.event,
      raceDayId: input.raceDayId,
      version: input.version,
      cursor: 0,
      changes: input.changes ?? null,
      dedupeSuffix: input.dedupeSuffix ?? null,
      actorIsDemo,
    },
    dedupeKey: `alert_fanout:${input.event}:${input.raceDayId}:v${input.version}${suffix}${demoTag}`,
  });
}

function parseDispatchPayload(payload: Record<string, unknown>): {
  event: RaceAlertEvent;
  raceDayId: number;
  version: number;
  cursor: number;
  changes: RaceAlertChangeInfo | null;
  dedupeSuffix: string | null;
  actorIsDemo: boolean;
} {
  const { event, raceDayId, version, cursor, changes, dedupeSuffix, actorIsDemo } = payload;
  if (!isAlertEvent(event)) throw new Error('Invalid dispatch_race_alerts event');
  if (typeof raceDayId !== 'number' || !isPgId(raceDayId)) {
    throw new Error('Invalid dispatch_race_alerts raceDayId');
  }
  if (typeof version !== 'number' || !isPgId(version)) {
    throw new Error('Invalid dispatch_race_alerts version');
  }
  if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0) {
    throw new Error('Invalid dispatch_race_alerts cursor');
  }
  if (dedupeSuffix !== null && dedupeSuffix !== undefined) {
    if (typeof dedupeSuffix !== 'string' || !SUFFIX_RE.test(dedupeSuffix)) {
      throw new Error('Invalid dispatch_race_alerts dedupeSuffix');
    }
  }
  if (actorIsDemo !== undefined && typeof actorIsDemo !== 'boolean') {
    throw new Error('Invalid dispatch_race_alerts actorIsDemo');
  }
  const cleanChanges =
    changes && typeof changes === 'object' && !Array.isArray(changes)
      ? (changes as RaceAlertChangeInfo)
      : null;
  return {
    event,
    raceDayId,
    version,
    cursor,
    changes: cleanChanges,
    dedupeSuffix: typeof dedupeSuffix === 'string' ? dedupeSuffix : null,
    actorIsDemo: actorIsDemo === true,
  };
}

async function enqueueBatchAlertMails(
  db: Db,
  parsed: ReturnType<typeof parseDispatchPayload>,
  rows: ReadonlyArray<{ id: number; user_id: string; email_verified: boolean }>,
): Promise<number> {
  const suffix = parsed.dedupeSuffix ? `:${parsed.dedupeSuffix}` : '';
  let enqueued = 0;
  for (const row of rows) {
    if (!row.email_verified) continue;
    await enqueue(db, {
      kind: 'race_alert_mail',
      payload: {
        alertId: Number(row.id), userId: row.user_id, event: parsed.event,
        raceDayId: parsed.raceDayId, version: parsed.version, changes: parsed.changes,
        dedupeSuffix: parsed.dedupeSuffix, actorIsDemo: parsed.actorIsDemo,
      },
      dedupeKey: `alert_mail:${parsed.event}:${parsed.raceDayId}:v${parsed.version}${suffix}:${row.user_id}`,
    });
    enqueued++;
  }
  return enqueued;
}

export async function dispatchRaceAlertBatch(
  db: Db,
  payload: Record<string, unknown>,
): Promise<DispatchRaceAlertsResult> {
  const parsed = parseDispatchPayload(payload);
  const [day] = await queryRows<{ status: string }>(db, sql`SELECT status FROM race_days WHERE id = ${parsed.raceDayId} LIMIT 1`);
  if (!day || day.status === 'finished' || day.status === 'cancelled') {
    return { scanned: 0, enqueued: 0, continued: false };
  }
  if (parsed.event === 'on_sale' && day.status !== 'on_sale') {
    return { scanned: 0, enqueued: 0, continued: false };
  }
  const flagCol = ALERT_FLAG_COLUMN[parsed.event];
  const rows = await queryRows<{ id: number; user_id: string; email_verified: boolean }>(
    db,
    sql`
      SELECT ra.id, ra.user_id, u.email_verified FROM race_alerts ra JOIN users u ON u.id = ra.user_id
      WHERE ra.id > ${parsed.cursor} AND u.is_demo = ${parsed.actorIsDemo}
        AND (ra.race_day_id = ${parsed.raceDayId} OR ra.race_series_id IN (SELECT r.series_id FROM races r WHERE r.race_day_id = ${parsed.raceDayId}))
        AND ${flagCol} = true
      ORDER BY ra.id ASC LIMIT ${BATCH_SIZE}
    `,
  );
  const enqueued = await enqueueBatchAlertMails(db, parsed, rows);
  const continued = rows.length === BATCH_SIZE;
  if (continued) {
    const lastId = Number(rows[rows.length - 1]!.id);
    const suffix = parsed.dedupeSuffix ? `:${parsed.dedupeSuffix}` : '';
    const demoTag = parsed.actorIsDemo ? ':demo' : '';
    await enqueue(db, {
      kind: 'dispatch_race_alerts',
      payload: {
        event: parsed.event, raceDayId: parsed.raceDayId, version: parsed.version,
        cursor: lastId, changes: parsed.changes, dedupeSuffix: parsed.dedupeSuffix, actorIsDemo: parsed.actorIsDemo,
      },
      dedupeKey: `alert_fanout:${parsed.event}:${parsed.raceDayId}:v${parsed.version}${suffix}${demoTag}:c${lastId}`,
    });
  }
  return { scanned: rows.length, enqueued, continued };
}
