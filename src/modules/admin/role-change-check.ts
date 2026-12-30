import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { requireActor } from '@/modules/access';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Role, Viewer } from '@/modules/identity';
import type { ChangeRoleError } from './types';

/**
 * Tells the admin before the confirmation step that a role change cannot succeed. It locks
 * nothing, so it only saves a pointless question: `changeRole` checks the same rules again.
 */
export async function checkRoleChange(
  db: Db,
  actor: Viewer | null,
  input: { userId: string; role: Role; expectedRole: Role },
): Promise<Result<{ isSelf: boolean }, ChangeRoleError>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (checkDemoAdminAction(auth.value, 'changeUserRoleAction') !== 'ALLOW') {
    return { ok: false, error: 'DEMO_READ_ONLY' };
  }

  const [target] = await db
    .select({ role: users.role, emailVerified: users.emailVerified })
    .from(users)
    .where(eq(users.id, input.userId));
  if (!target) return { ok: false, error: 'NOT_FOUND' };
  if (target.role !== input.expectedRole) return { ok: false, error: 'ROLE_CHANGED' };
  if (input.role !== 'customer' && !target.emailVerified) {
    return { ok: false, error: 'UNVERIFIED_USER' };
  }
  if (target.role === 'admin' && input.role !== 'admin') {
    const [others] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(
        and(
          eq(users.role, 'admin'),
          eq(users.emailVerified, true),
          eq(users.isDemo, false),
          ne(users.id, input.userId),
        ),
      );
    if (Number(others?.count ?? 0) === 0) return { ok: false, error: 'LAST_ADMIN' };
  }
  return { ok: true, value: { isSelf: auth.value.id === input.userId } };
}

/** The role a user has now, to show an admin whose page is out of date. */
export async function readUserRole(
  db: Db,
  actor: Viewer | null,
  userId: string,
): Promise<Role | null> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return null;
  const whereClause = auth.value.isDemo === true
    ? and(eq(users.id, userId), eq(users.isDemo, true))
    : eq(users.id, userId);
  const [target] = await db.select({ role: users.role }).from(users).where(whereClause);
  return target?.role ?? null;
}
