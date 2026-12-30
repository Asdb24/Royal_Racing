import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { requireActor } from './index';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

async function seedUser(opts: {
  id: string;
  role: 'customer' | 'gate' | 'admin';
  emailVerified?: boolean;
}): Promise<Viewer> {
  const email = `${opts.id}@example.com`;
  await db.insert(users).values({
    id: opts.id,
    name: `User ${opts.id}`,
    email,
    emailVerified: opts.emailVerified ?? true,
    role: opts.role,
    locale: 'en',
  });
  return {
    id: opts.id,
    name: `User ${opts.id}`,
    email,
    emailVerified: opts.emailVerified ?? true,
    role: opts.role,
    locale: 'en',
  };
}

describe('requireActor', () => {
  it('returns UNAUTHENTICATED for null viewer or deleted user', async () => {
    expect(await requireActor(db, null, 'admin')).toEqual({
      ok: false,
      error: 'UNAUTHENTICATED',
    });

    const staleViewer: Viewer = {
      id: 'missing-user',
      name: 'Ghost',
      email: 'ghost@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    };
    expect(await requireActor(db, staleViewer, 'admin')).toEqual({
      ok: false,
      error: 'UNAUTHENTICATED',
    });
  });

  it('re-reads role from the database and rejects a demoted admin with a stale session viewer', async () => {
    await seedUser({ id: 'u-other-admin', role: 'admin' });
    const staleAdmin = await seedUser({ id: 'u-demoted', role: 'admin' });
    expect((await requireActor(db, staleAdmin, 'admin')).ok).toBe(true);

    await db.update(users).set({ role: 'customer' }).where(eq(users.id, staleAdmin.id));

    expect(await requireActor(db, staleAdmin, 'admin')).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
  });

  it('returns fresh role and rejects unverified admin or insufficient role', async () => {
    const customer = await seedUser({ id: 'u-cust', role: 'customer' });
    const gate = await seedUser({ id: 'u-gate', role: 'gate' });
    const unverifiedAdmin = await seedUser({
      id: 'u-unver',
      role: 'admin',
      emailVerified: false,
    });

    expect(await requireActor(db, customer, 'admin', 'gate')).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
    expect(await requireActor(db, gate, 'admin')).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
    expect((await requireActor(db, gate, 'admin', 'gate')).ok).toBe(true);
    expect(await requireActor(db, unverifiedAdmin, 'admin')).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
  });
});
