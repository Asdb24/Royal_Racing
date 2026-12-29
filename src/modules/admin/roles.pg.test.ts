import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import * as schema from '@/db/schema';
import { auditLogs, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { changeRole } from './roles';

let pgDb: PgTestDb;
let db: Db;
let adminA: Viewer;
let adminB: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

async function resetTwoAdmins(): Promise<void> {
  await db.execute(sql`DELETE FROM users WHERE role <> 'admin'`);
  // Insert a temporary anchor admin so cleanup can delete previous test admins safely.
  await db
    .insert(users)
    .values({
      id: 'u-anchor',
      name: 'Anchor',
      email: 'anchor@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    })
    .onConflictDoUpdate({ target: users.id, set: { role: 'admin', emailVerified: true } });
  await db.execute(sql`DELETE FROM users WHERE id <> 'u-anchor'`);

  await db.insert(users).values([
    {
      id: 'u-a',
      name: 'Admin A',
      email: 'a@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    },
    {
      id: 'u-b',
      name: 'Admin B',
      email: 'b@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    },
  ]);
  await db.delete(users).where(eq(users.id, 'u-anchor'));
}

function getPgErrorCode(err: unknown): string | undefined {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function isLastAdminTriggerError(err: unknown): boolean {
  return getPgErrorCode(err) === 'P0001' && /LAST_ADMIN/.test(getRootErrorMessage(err));
}

async function deleteUserExpectingLastAdmin(cdb: Db, userId: string): Promise<'ok' | 'blocked'> {
  try {
    await cdb.delete(users).where(eq(users.id, userId));
    return 'ok';
  } catch (err) {
    if (isLastAdminTriggerError(err)) return 'blocked';
    throw err;
  }
}

async function countVerifiedAdmins(): Promise<number> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.emailVerified, true)));
  return rows.length;
}

beforeEach(async () => {
  await resetTwoAdmins();

  adminA = {
    id: 'u-a',
    name: 'Admin A',
    email: 'a@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
  adminB = {
    id: 'u-b',
    name: 'Admin B',
    email: 'b@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
});

async function runOnTwoConnections<A, B = A>(
  fnA: (cdb: Db) => Promise<A>,
  fnB: (cdb: Db) => Promise<B>,
): Promise<[A, B]> {
  const c1 = await pgDb.pool.connect();
  const c2 = await pgDb.pool.connect();
  try {
    const db1 = drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db;
    const db2 = drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db;
    return await Promise.all([fnA(db1), fnB(db2)]);
  } finally {
    c1.release();
    c2.release();
  }
}

describe('roles concurrency on real PostgreSQL', () => {
  it('two admins demoting each other concurrently always leaves at least one admin', async () => {
    const [resA, resB] = await runOnTwoConnections(
      (cdb) => changeRole(cdb, adminA, { userId: adminB.id, role: 'customer' }),
      (cdb) => changeRole(cdb, adminB, { userId: adminA.id, role: 'customer' }),
    );
    const okCount = [resA, resB].filter((r) => r.ok).length;
    expect(okCount).toBe(1);

    const admins = await db.select().from(users).where(eq(users.role, 'admin'));
    expect(admins).toHaveLength(1);
    const logs = await db.select().from(auditLogs);
    expect(logs.length).toBeGreaterThanOrEqual(1);
  });

  it('two admins self-demoting concurrently always leaves at least one admin', async () => {
    const [resA, resB] = await runOnTwoConnections(
      (cdb) => changeRole(cdb, adminA, { userId: adminA.id, role: 'customer' }),
      (cdb) => changeRole(cdb, adminB, { userId: adminB.id, role: 'customer' }),
    );
    const okCount = [resA, resB].filter((r) => r.ok).length;
    const lastAdminCount = [resA, resB].filter((r) => !r.ok && r.error === 'LAST_ADMIN').length;
    expect(okCount).toBe(1);
    expect(lastAdminCount).toBe(1);

    const admins = await db.select().from(users).where(eq(users.role, 'admin'));
    expect(admins).toHaveLength(1);
  });

  it('two admins deleting themselves concurrently via SQL always leaves at least one admin', async () => {
    const [r1, r2] = await runOnTwoConnections(
      (cdb) => deleteUserExpectingLastAdmin(cdb, adminA.id),
      (cdb) => deleteUserExpectingLastAdmin(cdb, adminB.id),
    );
    expect([r1, r2].filter((x) => x === 'ok')).toHaveLength(1);
    expect([r1, r2].filter((x) => x === 'blocked')).toHaveLength(1);

    expect(await countVerifiedAdmins()).toBe(1);
  });
});

describe('roles deadlock races on real PostgreSQL', () => {
  it('races changeRole against DELETE of the other admin across 20 rounds without 40P01 deadlock', async () => {
    for (let round = 0; round < 20; round++) {
      await resetTwoAdmins();
      const [roleRes, delRes] = await runOnTwoConnections(
        (cdb) => changeRole(cdb, adminA, { userId: adminB.id, role: 'customer' }),
        (cdb) => deleteUserExpectingLastAdmin(cdb, adminA.id),
      );
      if (!roleRes.ok) {
        expect(['UNAUTHENTICATED', 'FORBIDDEN', 'LAST_ADMIN']).toContain(roleRes.error);
      }
      expect(['ok', 'blocked']).toContain(delRes);
      expect(await countVerifiedAdmins()).toBeGreaterThanOrEqual(1);
    }
  });

  it('races self-demotion changeRole against DELETE of the other admin across 20 rounds without 40P01 deadlock', async () => {
    for (let round = 0; round < 20; round++) {
      await resetTwoAdmins();
      const [roleRes, delRes] = await runOnTwoConnections(
        (cdb) => changeRole(cdb, adminA, { userId: adminA.id, role: 'customer' }),
        (cdb) => deleteUserExpectingLastAdmin(cdb, adminB.id),
      );
      if (!roleRes.ok) {
        expect(['LAST_ADMIN']).toContain(roleRes.error);
      }
      expect(['ok', 'blocked']).toContain(delRes);
      expect(await countVerifiedAdmins()).toBeGreaterThanOrEqual(1);
    }
  });
});
