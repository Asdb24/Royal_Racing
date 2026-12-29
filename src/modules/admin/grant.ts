import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { users } from '@/db/schema';
import type { Result, Role } from '@/modules/identity';
import { recordAudit } from './audit';
import type { GrantAdminError } from './types';

export interface GrantAdminResult {
  id: string;
  name: string;
  role: Role;
  changed: boolean;
}

class GrantRollbackError extends Error {
  readonly payload: GrantAdminError;
  constructor(payload: GrantAdminError) {
    super('Grant rollback');
    this.payload = payload;
  }
}

export async function grantAdminByEmail(
  db: Db,
  rawEmail: string,
): Promise<Result<GrantAdminResult, GrantAdminError>> {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) {
    return { ok: false, error: 'INVALID_EMAIL' };
  }

  try {
    const value = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const rows = await queryRows<{
        id: string;
        name: string;
        email_verified: boolean;
        role: Role;
      }>(
        tdb,
        sql`
          SELECT id, name, email_verified, role
          FROM users
          WHERE lower(email) = ${normalized}
          FOR UPDATE
        `,
      );
      if (rows.length > 1) throw new GrantRollbackError('INVALID_EMAIL');
      const user = rows[0];
      if (!user) throw new GrantRollbackError('NOT_FOUND');
      if (!user.email_verified) throw new GrantRollbackError('EMAIL_NOT_VERIFIED');
      if (user.role === 'admin') {
        return { id: user.id, name: user.name, role: 'admin' as const, changed: false };
      }

      await tdb
        .update(users)
        .set({ role: 'admin', updatedAt: sql`clock_timestamp()` })
        .where(eq(users.id, user.id));

      await recordAudit(tdb, {
        actorId: null,
        action: 'user.grant_admin_cli',
        entity: 'user',
        entityId: user.id,
        before: { role: user.role },
        after: { role: 'admin' },
      });

      return { id: user.id, name: user.name, role: 'admin' as const, changed: true };
    });

    return { ok: true, value };
  } catch (err) {
    if (err instanceof GrantRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}
