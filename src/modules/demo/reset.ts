import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { settings } from '@/db/schema';
import { logEvent } from '@/lib/logger';
import type { Result } from '@/modules/identity';
import { deleteDemoBallotsBatched } from './reset-ballot';
import { deleteDemoPackagesBatched, deleteDemoRaceAlertsBatched } from './reset-bundles';
import { countActiveCheckoutDemoOrders, deleteNonActiveDemoOrdersBatched } from './reset-delete';
import {
  deleteDemoStaffCheckInsBatched,
  deleteExpiredDemoUsersBatched,
  deleteStaleRealCustomersBatched,
  resetInvoiceCounterIfEmpty,
} from './reset-delete-users';
import { deleteDemoResaleListingsBatched } from './reset-resale';
import { restoreDemoBaseline } from './reset-restore';
import { deleteDemoWaitlistBatched } from './reset-waitlist';
import type { DemoResetError, DemoResetOptions, DemoResetResult } from './types';

const RESET_LOCK_KEY = 'demo_reset_lock';
const LAST_RESET_KEY = 'demo_last_reset_at';
export const DEFAULT_RESET_LEASE_SECONDS = 600;

async function acquireResetLock(db: Db, runId: string, leaseSeconds: number): Promise<boolean> {
  const safeLease = Math.max(10, Math.round(leaseSeconds));
  const rows = await queryRows<{ key: string }>(
    db,
    sql`
      INSERT INTO settings (key, value, version, updated_at)
      VALUES (
        ${RESET_LOCK_KEY},
        jsonb_build_object(
          'runId', ${runId}::text,
          'lockedUntil', (clock_timestamp() + make_interval(secs => ${safeLease}::int))::text
        ),
        1,
        clock_timestamp()
      )
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        version = settings.version + 1,
        updated_at = clock_timestamp()
      WHERE (settings.value->>'lockedUntil')::timestamptz <= clock_timestamp()
      RETURNING key
    `,
  );
  return rows.length > 0;
}

async function renewResetLock(db: Db, runId: string, leaseSeconds: number): Promise<boolean> {
  const safeLease = Math.max(10, Math.round(leaseSeconds));
  const rows = await queryRows<{ key: string }>(
    db,
    sql`
      UPDATE settings
      SET value = jsonb_build_object(
            'runId', ${runId}::text,
            'lockedUntil', (clock_timestamp() + make_interval(secs => ${safeLease}::int))::text
          ),
          version = version + 1,
          updated_at = clock_timestamp()
      WHERE key = ${RESET_LOCK_KEY}
        AND value->>'runId' = ${runId}
        AND (value->>'lockedUntil')::timestamptz > clock_timestamp()
      RETURNING key
    `,
  );
  return rows.length > 0;
}

async function releaseResetLock(db: Db, runId: string): Promise<void> {
  await db.execute(sql`
    UPDATE settings
    SET value = jsonb_build_object(
          'runId', null,
          'lockedUntil', (clock_timestamp() - interval '1 second')::text
        ),
        updated_at = clock_timestamp()
    WHERE key = ${RESET_LOCK_KEY}
      AND value->>'runId' = ${runId}
  `);
}

async function recordLastResetAtIfOwned(db: Db, runId: string, resetAt: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const owned = await queryRows<{ key: string }>(
      tdb,
      sql`
        SELECT key FROM settings
        WHERE key = ${RESET_LOCK_KEY}
          AND value->>'runId' = ${runId}
          AND (value->>'lockedUntil')::timestamptz > clock_timestamp()
        FOR UPDATE
      `,
    );
    if (owned.length === 0) return false;
    await tdb.execute(sql`
      INSERT INTO settings (key, value, version, updated_at)
      VALUES (${LAST_RESET_KEY}, to_jsonb(${resetAt}::text), 1, clock_timestamp())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        version = settings.version + 1,
        updated_at = clock_timestamp()
    `);
    return true;
  });
}

export async function readDemoLastResetAt(db: Db): Promise<Date | null> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, LAST_RESET_KEY));
  if (typeof row?.value !== 'string') return null;
  const parsed = new Date(row.value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function isDemoResetInProgress(db: Db): Promise<boolean> {
  const rows = await queryRows<{ active: boolean }>(
    db,
    sql`
      SELECT ((value->>'lockedUntil')::timestamptz > clock_timestamp()) AS active
      FROM settings
      WHERE key = ${RESET_LOCK_KEY}
    `,
  );
  return rows[0]?.active === true;
}

async function executeResetPhases(
  db: Db,
  runId: string,
  leaseSeconds: number,
  opts: DemoResetOptions,
): Promise<Result<DemoResetResult, DemoResetError>> {
  const checkLease = (conn: Db = db) => renewResetLock(conn, runId, leaseSeconds);

  const skippedActiveCheckouts = await countActiveCheckoutDemoOrders(db);
  await opts.hooks?.onStep?.('after_protect_active');

  const ordersRes = await deleteNonActiveDemoOrdersBatched(db, checkLease);
  if (ordersRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };
  await opts.hooks?.onStep?.('after_delete_demo_orders');

  const resaleRes = await deleteDemoResaleListingsBatched(db, checkLease);
  if (resaleRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };

  const waitlistRes = await deleteDemoWaitlistBatched(db, checkLease);
  if (waitlistRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };

  const ballotsRes = await deleteDemoBallotsBatched(db, checkLease);
  if (ballotsRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };

  const packagesRes = await deleteDemoPackagesBatched(db, checkLease);
  if (packagesRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };

  const alertsRes = await deleteDemoRaceAlertsBatched(db, checkLease);
  if (alertsRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };

  const staffCheckInsRes = await deleteDemoStaffCheckInsBatched(db, checkLease);
  if (staffCheckInsRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };

  const demoUsersRes = await deleteExpiredDemoUsersBatched(db, checkLease);
  if (demoUsersRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };
  await opts.hooks?.onStep?.('after_delete_expired_demo_users');

  const staleUsersRes = await deleteStaleRealCustomersBatched(db, checkLease);
  if (staleUsersRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };
  await opts.hooks?.onStep?.('after_delete_stale_real_users');

  if (!(await checkLease())) return { ok: false, error: 'LEASE_LOST' };
  const invoiceCounterReset = await resetInvoiceCounterIfEmpty(db);
  await opts.hooks?.onStep?.('after_reset_invoice_counter');

  if (!(await checkLease())) return { ok: false, error: 'LEASE_LOST' };
  const restoreRes = await restoreDemoBaseline(db, opts.dataDir, { checkLease, onStep: opts.hooks?.onStep });
  if (restoreRes.leaseLost) return { ok: false, error: 'LEASE_LOST' };
  await opts.hooks?.onStep?.('after_restore_baseline');

  const resetAt = new Date().toISOString();
  if (!(await recordLastResetAtIfOwned(db, runId, resetAt))) {
    return { ok: false, error: 'LEASE_LOST' };
  }

  return {
    ok: true,
    value: {
      deletedOrders: ordersRes.deletedOrders,
      deletedExpiredDemoUsers: demoUsersRes.deletedUsers,
      deletedStaleRealUsers: staleUsersRes.deletedUsers,
      deletedDemoBallotEntries: ballotsRes.deletedEntries,
      deletedDemoLotteries: ballotsRes.deletedLotteries,
      deletedDemoWaitlistEntries: waitlistRes.deletedEntries,
      deletedDemoResaleListings: resaleRes.deletedListings,
      deletedDemoPackages: packagesRes.deletedPackages,
      deletedDemoRaceAlerts: alertsRes.deletedAlerts,
      skippedActiveCheckouts,
      invoiceCounterReset,
      contentRestored: restoreRes.contentRestored,
      resetAt,
    },
  };
}

export async function runDemoReset(
  db: Db,
  opts: DemoResetOptions,
): Promise<Result<DemoResetResult, DemoResetError>> {
  if (!opts.demoMode) {
    return { ok: false, error: 'DEMO_MODE_DISABLED' };
  }
  const runId = crypto.randomUUID();
  const leaseSeconds = opts.leaseSeconds ?? DEFAULT_RESET_LEASE_SECONDS;
  const acquired = await acquireResetLock(db, runId, leaseSeconds);
  if (!acquired) {
    return { ok: false, error: 'ALREADY_RUNNING' };
  }

  try {
    return await executeResetPhases(db, runId, leaseSeconds, opts);
  } finally {
    await releaseResetLock(db, runId).catch((err: unknown) => {
      logEvent('warn', 'demo.reset_lock_release_failed', {
        errorType: err instanceof Error ? err.name : 'UnknownError',
      });
    });
  }
}
