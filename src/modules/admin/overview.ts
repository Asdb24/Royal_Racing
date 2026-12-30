import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { auditLogs, raceDays, users } from '@/db/schema';
import type { Result, Role, Viewer } from '@/modules/identity';
import { countDeadJobs } from '@/modules/outbox';
import { countFailedRefunds } from '@/modules/payments';
import { requireActor } from '@/modules/access';
import { queryAuditRows } from './audit';
import type { AdminOverview, RaceDayStatus } from './types';

export async function getAdminOverview(
  db: Db,
  actor: Viewer | null,
): Promise<Result<AdminOverview, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  // The same rows as the recovery page this overview links to.
  const demoOnly = auth.value.isDemo === true;

  const [dayRows, userRows, auditCountRows, recentAudit, failedRefundCount, deadJobCount] = await Promise.all([
    db
      .select({ status: raceDays.status, count: sql<number>`count(*)::int` })
      .from(raceDays)
      .groupBy(raceDays.status),
    db
      .select({ role: users.role, count: sql<number>`count(*)::int` })
      .from(users)
      .groupBy(users.role),
    db.select({ total: sql<number>`count(*)::int` }).from(auditLogs),
    queryAuditRows(db, { limit: 5, offset: 0 }),
    countFailedRefunds(db, demoOnly),
    countDeadJobs(db, demoOnly),
  ]);

  const raceDayCounts: Record<RaceDayStatus, number> = {
    draft: 0,
    on_sale: 0,
    closed: 0,
    finished: 0,
    cancelled: 0,
  };
  for (const row of dayRows) {
    raceDayCounts[row.status] = Number(row.count);
  }

  const userCounts: Record<Role, number> = {
    customer: 0,
    gate: 0,
    admin: 0,
  };
  for (const row of userRows) {
    userCounts[row.role] = Number(row.count);
  }

  return {
    ok: true,
    value: {
      raceDayCounts,
      userCounts,
      auditTotal: Number(auditCountRows[0]?.total ?? 0),
      recentAudit,
      failedRefundCount,
      deadJobCount,
    },
  };
}
