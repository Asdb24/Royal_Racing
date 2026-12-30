import fs from 'node:fs';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { lockImporter } from '@/importer/lock';
import { importAll } from '@/importer/plan';
import {
  DEFAULT_RACE_DAY_STATUS,
  DEFAULT_REFUND_POLICY_VALUES,
  DEFAULT_STAND_PRICES,
} from '@/lib/baseline-defaults';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { logEvent } from '@/lib/logger';
import { DEFAULT_PHASE7_LIMITS, PHASE7_SETTING_KEYS } from '@/lib/phase7-settings';
import { realOnSaleAlertExistsSql, realRaceDayActivityExistsSql } from './real-race-day-activity';

const SETTINGS_LOCK_KEY = 7281901;
const baselineSettings = (): Array<[string, number | object]> => [
  ['hold_minutes', DEFAULT_BOOKING_LIMITS.holdMinutes],
  ['hold_extensions', DEFAULT_BOOKING_LIMITS.holdExtensions],
  ['tickets_per_day', DEFAULT_BOOKING_LIMITS.ticketsPerDay],
  ['sales_close_minutes', DEFAULT_BOOKING_LIMITS.salesCloseMinutes],
  ['refund_policy', DEFAULT_REFUND_POLICY_VALUES],
  [PHASE7_SETTING_KEYS.transferExpiryHours, DEFAULT_PHASE7_LIMITS.transferExpiryHours],
  [PHASE7_SETTING_KEYS.waitlistOfferMinutes, DEFAULT_PHASE7_LIMITS.waitlistOfferMinutes],
  [PHASE7_SETTING_KEYS.ballotClaimHours, DEFAULT_PHASE7_LIMITS.ballotClaimHours],
  [PHASE7_SETTING_KEYS.maxAlertsPerUser, DEFAULT_PHASE7_LIMITS.maxAlertsPerUser],
];

async function restoreDefaultSettings(db: Db): Promise<void> {
  const entries = baselineSettings();
  await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${SETTINGS_LOCK_KEY})`);
    await tdb.execute(sql`
      SELECT key FROM settings
      WHERE key = ANY(${sql.param(entries.map(([key]) => key))}::text[])
      ORDER BY key ASC
      FOR UPDATE
    `);
    for (const [key, value] of entries) {
      await tdb.execute(sql`
        INSERT INTO settings (key, value, version, updated_at)
        VALUES (${key}, ${JSON.stringify(value)}::jsonb, 1, clock_timestamp())
        ON CONFLICT (key) DO UPDATE
          SET value = EXCLUDED.value,
              version = settings.version + 1,
              updated_at = clock_timestamp()
      `);
    }
  });
}

async function restoreSafeRaceDays(tdb: Db, safeIds: readonly number[], defaultPolicy: string): Promise<void> {
  const safeIdsArr = sql`${sql.param([...safeIds])}::int[]`;
  await tdb.execute(sql`
    UPDATE race_days rd
    SET status = ${DEFAULT_RACE_DAY_STATUS}::race_day_status,
        gate_open = false,
        refund_policy = ${defaultPolicy}::jsonb,
        version = rd.version + 1
    WHERE rd.id = ANY(${safeIdsArr})
      AND (
        rd.status <> ${DEFAULT_RACE_DAY_STATUS}::race_day_status
        OR rd.gate_open = true
        OR rd.refund_policy <> ${defaultPolicy}::jsonb
      )
  `);

  const updatedPriceDays = new Set<number>();
  for (const country of ['US', 'JP'] as const) {
    const { prices } = DEFAULT_STAND_PRICES[country];
    const nextPrice = sql`CASE st.code
      WHEN 'bend' THEN ${prices.bend}::int
      WHEN 'main' THEN ${prices.main}::int
      WHEN 'finish' THEN ${prices.finish}::int
      WHEN 'standing' THEN ${prices.standing}::int
      ELSE rds.price_minor
    END`;
    const changed = await queryRows<{ race_day_id: number }>(
      tdb,
      sql`
        UPDATE race_day_stands rds
        SET price_minor = ${nextPrice}
        FROM stands st, venues v
        WHERE st.id = rds.stand_id
          AND v.id = rds.venue_id
          AND rds.race_day_id = ANY(${safeIdsArr})
          AND v.status IN ('active', 'seasonal')
          AND v.country = ${country}::country
          AND rds.price_minor IS DISTINCT FROM ${nextPrice}
        RETURNING rds.race_day_id
      `,
    );
    for (const row of changed) updatedPriceDays.add(Number(row.race_day_id));
  }
  if (updatedPriceDays.size > 0) {
    await tdb.execute(sql`
      UPDATE race_days
      SET version = version + 1
      WHERE id = ANY(${sql.param([...updatedPriceDays])}::int[])
    `);
  }
}

async function restoreRaceDaysAndPrices(
  db: Db,
  assertLease?: (conn: Db) => Promise<boolean>,
): Promise<boolean> {
  const defaultPolicy = JSON.stringify(DEFAULT_REFUND_POLICY_VALUES);
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order: importer advisory lock -> race_days ORDER BY id ASC
    await lockImporter(tdb);
    const lockedDays = await queryRows<{ id: number }>(
      tdb,
      sql`
        SELECT rd.id
        FROM race_days rd
        JOIN venues v ON v.id = rd.venue_id
        WHERE v.status IN ('active', 'seasonal')
          AND EXISTS (SELECT 1 FROM stands st WHERE st.venue_id = v.id)
        ORDER BY rd.id ASC
        FOR UPDATE OF rd
      `,
    );
    if (assertLease && !(await assertLease(tdb))) return false;
    if (lockedDays.length === 0) return true;

    const lockedIds = lockedDays.map((r) => Number(r.id));
    // Re-check after holding FOR UPDATE because READ COMMITTED does not re-evaluate subqueries.
    const safeRows = await queryRows<{ id: number }>(
      tdb,
      sql`
        SELECT rd.id
        FROM race_days rd
        WHERE rd.id = ANY(${sql.param(lockedIds)}::int[])
          AND EXISTS (SELECT 1 FROM race_day_stands rds WHERE rds.race_day_id = rd.id)
          AND NOT ${realRaceDayActivityExistsSql(sql`rd.id`)}
          AND NOT (rd.status <> 'on_sale' AND ${realOnSaleAlertExistsSql(sql`rd.id`)})
          AND NOT EXISTS (
            SELECT 1 FROM orders o
            WHERE (
                o.race_day_id = rd.id
                OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = rd.id)
              )
              AND o.is_demo = true
              AND (
                o.status IN ('paid', 'partially_refunded')
                OR (o.status = 'pending' AND o.expires_at > clock_timestamp())
              )
          )
        ORDER BY rd.id ASC
      `,
    );
    if (safeRows.length === 0) return true;
    await restoreSafeRaceDays(tdb, safeRows.map((r) => Number(r.id)), defaultPolicy);
    return true;
  });
}

export interface RestoreBaselineOptions {
  checkLease?: (conn?: Db) => Promise<boolean>;
  onStep?: (step: 'after_restore_settings' | 'after_restore_race_days') => Promise<void>;
}

export interface RestoreBaselineResult {
  contentRestored: boolean;
  leaseLost: boolean;
}

export async function restoreDemoBaseline(
  db: Db,
  dataDir: string | null | undefined,
  opts?: RestoreBaselineOptions,
): Promise<RestoreBaselineResult> {
  await restoreDefaultSettings(db);
  await opts?.onStep?.('after_restore_settings');
  if (opts?.checkLease && !(await opts.checkLease())) {
    return { contentRestored: false, leaseLost: true };
  }

  const daysOk = await restoreRaceDaysAndPrices(db, opts?.checkLease);
  if (!daysOk) {
    return { contentRestored: false, leaseLost: true };
  }
  await opts?.onStep?.('after_restore_race_days');
  if (opts?.checkLease && !(await opts.checkLease())) {
    return { contentRestored: false, leaseLost: true };
  }

  if (dataDir && fs.existsSync(dataDir)) {
    const report = await importAll(db, dataDir, { write: true, allowMissing: true });
    if (!report.ok) {
      const missingCount = report.files.reduce((sum, file) => sum + file.missing.length, 0);
      logEvent('warn', 'demo.reset_import_failed', {
        adminConflictCount: report.adminConflicts?.length ?? 0,
        blockedCount: report.blocked?.length ?? 0,
        missingCount,
      });
      return { contentRestored: false, leaseLost: false };
    }
    return { contentRestored: true, leaseLost: false };
  }
  return { contentRestored: false, leaseLost: false };
}
