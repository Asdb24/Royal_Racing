import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { users } from '@/db/schema';
import { checkDemoAdminAction, maskEmailForDemoAdmin } from '@/modules/demo';
import { escapeLikePattern } from '@/modules/race-days';
import type { Locale, Result, Role, Viewer } from '@/modules/identity';
import { requireActor, verifyActorRow } from '@/modules/access';
import { recordAudit } from './audit';
import type { AdminUserListResult, AdminUserSummary, ChangeRoleError } from './types';

const USERS_PAGE_SIZE = 25;
const ADMIN_ROLE_LOCK_KEY = 7281902;
const VALID_ROLES = new Set<string>(['customer', 'gate', 'admin']);

class RoleRollbackError extends Error {
  readonly payload: ChangeRoleError;
  constructor(payload: ChangeRoleError) {
    super('Role rollback');
    this.payload = payload;
  }
}

interface LockedUserRow {
  id: string;
  name: string;
  email: string;
  email_verified: boolean;
  role: Role;
  locale: Locale;
  created_at: Date | string;
  is_demo?: boolean;
  demo_expires_at?: Date | string | null;
  db_now?: Date | string;
}

function toSummary(row: LockedUserRow): AdminUserSummary {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    emailVerified: row.email_verified,
    role: row.role,
    locale: row.locale,
    createdAt: new Date(row.created_at),
  };
}

function buildUserFilter(filter: { q?: string; role?: Role }, actorIsDemo: boolean): SQL | undefined {
  const conditions: SQL[] = [];
  if (actorIsDemo) {
    conditions.push(eq(users.isDemo, true));
  }
  if (filter.role && VALID_ROLES.has(filter.role)) {
    conditions.push(eq(users.role, filter.role));
  }
  const q = filter.q?.trim() ?? '';
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(or(sql`${users.name} ILIKE ${pattern} ESCAPE '\\'`, sql`${users.email} ILIKE ${pattern} ESCAPE '\\'`)!);
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listAdminUsers(
  db: Db,
  actor: Viewer | null,
  filter: { q?: string; role?: Role; page?: number } = {},
): Promise<Result<AdminUserListResult, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const actorIsDemo = auth.value.isDemo === true;

  const whereClause = buildUserFilter(filter, actorIsDemo);
  const [counts] = await db
    .select({
      total: sql<number>`count(*)::int`,
    })
    .from(users)
    .where(whereClause);
  const [adminRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.emailVerified, true), eq(users.isDemo, actorIsDemo)));

  const total = Number(counts?.total ?? 0);
  const adminCount = Number(adminRow?.total ?? 0);
  if (total === 0) {
    return { ok: true, value: { items: [], total: 0, page: 1, pages: 1, adminCount } };
  }

  const pages = Math.max(1, Math.ceil(total / USERS_PAGE_SIZE));
  const rawPage = filter.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;

  const rawItems = await db
    .select({
      id: users.id, name: users.name, email: users.email, emailVerified: users.emailVerified,
      role: users.role, locale: users.locale, createdAt: users.createdAt, isDemo: users.isDemo,
    })
    .from(users)
    .where(whereClause)
    .orderBy(sql`CASE ${users.role} WHEN 'admin' THEN 1 WHEN 'gate' THEN 2 ELSE 3 END`, asc(users.createdAt), asc(users.id))
    .limit(USERS_PAGE_SIZE)
    .offset((page - 1) * USERS_PAGE_SIZE);
  const items = rawItems.map(({ isDemo, ...rest }) => ({
    ...rest,
    email: maskEmailForDemoAdmin(rest.email, isDemo, actorIsDemo) ?? '',
  }));

  return { ok: true, value: { items, total, page, pages, adminCount } };
}

async function ensureCanDemoteAdmin(tdb: Db, targetId: string): Promise<void> {
  const [otherAdmins] = await queryRows<{ c: number }>(
    tdb,
    sql`SELECT count(*)::int AS c FROM users WHERE role = 'admin' AND email_verified = true AND is_demo = false AND id <> ${targetId}`,
  );
  if (Number(otherAdmins?.c ?? 0) === 0) {
    throw new RoleRollbackError('LAST_ADMIN');
  }
}

function verifyLockedActor(row: LockedUserRow | undefined) {
  return verifyActorRow(
    row
      ? {
          id: row.id,
          name: row.name,
          email: row.email,
          emailVerified: row.email_verified,
          role: row.role,
          locale: row.locale,
          isDemo: Boolean(row.is_demo),
          demoExpiresAt: row.demo_expires_at,
          dbNow: row.db_now,
        }
      : undefined,
    ['admin'],
  );
}

async function runChangeRoleTx(
  tdb: Db,
  actor: Viewer | null,
  input: { userId: string; role: Role; expectedRole?: Role },
): Promise<AdminUserSummary> {
  if (!actor?.id) throw new RoleRollbackError('UNAUTHENTICATED');

  const ids = [...new Set([actor.id, input.userId])].sort();
  const idList = sql.join(ids.map((id) => sql`${id}::text`), sql`, `);
  // Lock users rows before advisory lock to match AFTER trigger zz_prevent_last_admin_removal.
  const locked = await queryRows<LockedUserRow>(
    tdb,
    sql`
      SELECT id, name, email, email_verified, role, locale, created_at, is_demo, demo_expires_at, clock_timestamp() AS db_now
      FROM users WHERE id IN (${idList}) ORDER BY id FOR UPDATE
    `,
  );

  const byId = new Map(locked.map((row) => [row.id, row]));
  const auth = verifyLockedActor(byId.get(actor.id));
  if (!auth.ok) throw new RoleRollbackError(auth.error);
  if (checkDemoAdminAction(auth.value, 'changeUserRoleAction') !== 'ALLOW') {
    throw new RoleRollbackError('DEMO_READ_ONLY');
  }
  if (!VALID_ROLES.has(input.role)) throw new RoleRollbackError('INVALID_ROLE');

  const target = byId.get(input.userId);
  if (!target) throw new RoleRollbackError('NOT_FOUND');
  if (
    input.expectedRole !== undefined &&
    VALID_ROLES.has(input.expectedRole) &&
    target.role !== input.expectedRole
  ) {
    throw new RoleRollbackError('ROLE_CHANGED');
  }
  if (input.role !== 'customer' && !target.email_verified) {
    throw new RoleRollbackError('UNVERIFIED_USER');
  }
  if (target.role === input.role) return toSummary(target);
  if (target.role === 'admin' && input.role !== 'admin') {
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${ADMIN_ROLE_LOCK_KEY})`);
    await ensureCanDemoteAdmin(tdb, target.id);
  }

  await tdb
    .update(users)
    .set({ role: input.role, updatedAt: sql`clock_timestamp()` })
    .where(eq(users.id, target.id));
  await recordAudit(tdb, {
    actorId: auth.value.id,
    action: 'user.change_role',
    entity: 'user',
    entityId: target.id,
    before: { role: target.role },
    after: { role: input.role },
  });
  return toSummary({ ...target, role: input.role });
}

export async function changeRole(
  db: Db,
  actor: Viewer | null,
  input: { userId: string; role: Role; expectedRole?: Role },
): Promise<Result<AdminUserSummary, ChangeRoleError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (checkDemoAdminAction(preAuth.value, 'changeUserRoleAction') !== 'ALLOW') {
    return { ok: false, error: 'DEMO_READ_ONLY' };
  }

  try {
    const updated = await db.transaction((tx) =>
      runChangeRoleTx(tx as unknown as Db, actor, input),
    );
    return { ok: true, value: updated };
  } catch (err) {
    if (err instanceof RoleRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}
