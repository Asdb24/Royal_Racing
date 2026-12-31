import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { users } from '@/db/schema';
import { isDemoAccountActive } from '@/lib/demo-active';
import type { Locale, Result, Role, Viewer } from '@/modules/identity';

interface FreshUserRow {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: Role;
  locale: Locale;
  isDemo?: boolean;
  demoExpiresAt?: Date | string | null;
  dbNow?: Date | string;
}

export function verifyActorRow(
  row: FreshUserRow | undefined,
  roles: readonly Role[],
): Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'> {
  if (!row) {
    return { ok: false, error: 'UNAUTHENTICATED' };
  }
  if (!isDemoAccountActive(row, row.dbNow)) {
    return { ok: false, error: 'UNAUTHENTICATED' };
  }
  if (!row.emailVerified || !roles.includes(row.role)) {
    return { ok: false, error: 'FORBIDDEN' };
  }
  return {
    ok: true,
    value: {
      id: row.id,
      name: row.name,
      email: row.email,
      emailVerified: row.emailVerified,
      role: row.role,
      locale: row.locale,
      isDemo: row.isDemo === true,
    },
  };
}

export async function requireActor(
  db: Db,
  viewer: Viewer | null,
  ...roles: Role[]
): Promise<Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  if (!viewer?.id) {
    return { ok: false, error: 'UNAUTHENTICATED' };
  }
  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      emailVerified: users.emailVerified,
      role: users.role,
      locale: users.locale,
      isDemo: users.isDemo,
      demoExpiresAt: users.demoExpiresAt,
      dbNow: sql<Date | string>`clock_timestamp()`,
    })
    .from(users)
    .where(eq(users.id, viewer.id));
  return verifyActorRow(row, roles);
}

type UserLock = 'FOR SHARE' | 'FOR UPDATE';

async function lockUserRow(tx: Db, id: string, lock: UserLock): Promise<FreshUserRow | undefined> {
  const [row] = await queryRows<{
    id: string;
    name: string;
    email: string;
    email_verified: boolean;
    role: Role;
    locale: Locale;
    is_demo: boolean;
    demo_expires_at: Date | string | null;
    db_now: Date | string;
  }>(
    tx,
    sql`SELECT id, name, email, email_verified, role, locale, is_demo, demo_expires_at, clock_timestamp() AS db_now FROM users WHERE id = ${id} ${sql.raw(lock)}`,
  );
  return row && {
    id: row.id,
    name: row.name,
    email: row.email,
    emailVerified: row.email_verified,
    role: row.role,
    locale: row.locale,
    isDemo: Boolean(row.is_demo),
    demoExpiresAt: row.demo_expires_at,
    dbNow: row.db_now,
  };
}

export async function lockAndVerifyActor(
  tx: Db,
  viewer: Viewer | null,
  ...roles: Role[]
): Promise<Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  if (!viewer?.id) {
    return { ok: false, error: 'UNAUTHENTICATED' };
  }
  return verifyActorRow(await lockUserRow(tx, viewer.id, 'FOR SHARE'), roles);
}

/**
 * Locks the buyer of an order and the person acting on it, in id order. The actor's row is only
 * shared: taking it for update after a shared lock makes two refunds by one admin wait for each other.
 */
export async function lockBuyerAndVerifyActor(
  tx: Db,
  actorId: string,
  buyerId: string | null,
  ...roles: Role[]
): Promise<Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const uniqueIds = [...new Set([actorId, buyerId ?? actorId])];
  // Sort using PostgreSQL's own collation so lock order matches SQL ORDER BY id ASC queries.
  const orderedIds =
    uniqueIds.length > 1
      ? (
          await queryRows<{ id: string }>(
            tx,
            sql`SELECT id FROM users WHERE id = ANY(${sql.param(uniqueIds)}::text[]) ORDER BY id ASC`,
          )
        ).map((row) => row.id)
      : uniqueIds;
  let actorRow: FreshUserRow | undefined;
  for (const id of orderedIds) {
    const row = await lockUserRow(tx, id, id === buyerId ? 'FOR UPDATE' : 'FOR SHARE');
    if (id === actorId) actorRow = row;
  }
  return verifyActorRow(actorRow, roles);
}
