import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

const USER_BATCH_SIZE = 50;

async function deleteUnusedDemoPackage(tdb: Db, packageId: number): Promise<number> {
  // Shared lock order: race_days -> packages
  await tdb.execute(sql`
    SELECT id FROM race_days
    WHERE id IN (SELECT race_day_id FROM package_race_days WHERE package_id = ${packageId})
    ORDER BY id ASC FOR SHARE
  `);
  await tdb.execute(sql`SELECT id FROM packages WHERE id = ${packageId} FOR UPDATE`);
  // Asked under the lock: somebody may have put this bundle on hold a moment ago.
  const [row] = await queryRows<{ unused: boolean }>(
    tdb,
    sql`
      SELECT NOT EXISTS (SELECT 1 FROM orders o WHERE o.package_id = p.id) AS unused
      FROM packages p WHERE p.id = ${packageId} AND p.is_demo = true
    `,
  );
  if (!row?.unused) return 0;
  await tdb.execute(sql`DELETE FROM package_race_days WHERE package_id = ${packageId}`);
  await tdb.execute(sql`DELETE FROM packages WHERE id = ${packageId}`);
  return 1;
}

/** Runs after the demo orders are gone. A bundle that still has an order is at somebody's checkout and stays. */
export async function deleteDemoPackagesBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedPackages: number; leaseLost: boolean }> {
  let deletedPackages = 0;
  const candidates = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT p.id FROM packages p
      WHERE p.is_demo = true AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.package_id = p.id)
      ORDER BY p.id ASC
    `,
  );
  for (const { id } of candidates) {
    if (onBatch && !(await onBatch())) return { deletedPackages, leaseLost: true };
    deletedPackages += await db.transaction((tx) => deleteUnusedDemoPackage(tx as unknown as Db, Number(id)));
  }
  return { deletedPackages, leaseLost: false };
}

async function deleteAlertsOfUsers(tdb: Db, userIds: readonly string[]): Promise<number> {
  const users = sql`${sql.param([...userIds])}::text[]`;
  // Shared lock order: users -> race_alerts
  await tdb.execute(sql`SELECT id FROM users WHERE id = ANY(${users}) ORDER BY id ASC FOR UPDATE`);
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT ra.id FROM race_alerts ra
      WHERE ra.user_id = ANY(${users})
        AND NOT EXISTS (
          SELECT 1 FROM orders o
          WHERE o.user_id = ra.user_id AND o.status = 'pending' AND o.expires_at > clock_timestamp()
        )
      ORDER BY ra.id ASC FOR UPDATE OF ra
    `,
  );
  if (rows.length === 0) return 0;
  const ids = rows.map((r) => Number(r.id));
  await tdb.execute(sql`DELETE FROM race_alerts WHERE id = ANY(${sql.param(ids)}::int[])`);
  await tdb.execute(sql`
    DELETE FROM outbox
    WHERE kind = 'race_alert_mail' AND payload->>'alertId' = ANY(${sql.param(ids.map(String))}::text[])
  `);
  return ids.length;
}

export async function deleteDemoRaceAlertsBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedAlerts: number; leaseLost: boolean }> {
  let deletedAlerts = 0;
  let afterId = '';
  while (true) {
    if (onBatch && !(await onBatch())) return { deletedAlerts, leaseLost: true };
    const users = await queryRows<{ id: string }>(
      db,
      sql`
        SELECT u.id FROM users u
        WHERE u.is_demo = true AND u.id > ${afterId}
          AND EXISTS (SELECT 1 FROM race_alerts ra WHERE ra.user_id = u.id)
        ORDER BY u.id ASC LIMIT ${USER_BATCH_SIZE}
      `,
    );
    if (users.length === 0) break;
    const ids = users.map((r) => r.id);
    afterId = ids[ids.length - 1]!;
    deletedAlerts += await db.transaction((tx) => deleteAlertsOfUsers(tx as unknown as Db, ids));
  }
  await db.execute(sql`DELETE FROM outbox WHERE kind = 'dispatch_race_alerts' AND payload->>'actorIsDemo' = 'true'`);
  return { deletedAlerts, leaseLost: false };
}
