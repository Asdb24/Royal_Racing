import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { users } from '@/db/schema';
import type { Locale, Result, Role, Viewer } from '@/modules/identity';

interface FreshUserRow {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: Role;
  locale: Locale;
}

export function verifyActorRow(
  row: FreshUserRow | undefined,
  roles: readonly Role[],
): Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'> {
  if (!row) {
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
    })
    .from(users)
    .where(eq(users.id, viewer.id));
  return verifyActorRow(row, roles);
}

export async function lockAndVerifyActor(
  tx: Db,
  viewer: Viewer | null,
  ...roles: Role[]
): Promise<Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  if (!viewer?.id) {
    return { ok: false, error: 'UNAUTHENTICATED' };
  }
  const rows = await queryRows<{
    id: string;
    name: string;
    email: string;
    email_verified: boolean;
    role: Role;
    locale: Locale;
  }>(
    tx,
    sql`
      SELECT id, name, email, email_verified, role, locale
      FROM users
      WHERE id = ${viewer.id}
      FOR SHARE
    `,
  );
  const raw = rows[0];
  return verifyActorRow(
    raw
      ? {
          id: raw.id,
          name: raw.name,
          email: raw.email,
          emailVerified: raw.email_verified,
          role: raw.role,
          locale: raw.locale,
        }
      : undefined,
    roles,
  );
}
