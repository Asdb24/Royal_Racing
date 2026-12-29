import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import { auditLogs, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { listAudit, recordAudit } from './audit';

let db: Db;
let admin: Viewer;
let customer: Viewer;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values([
    {
      id: 'u-admin',
      name: 'Admin One',
      email: 'admin-secret@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    },
    {
      id: 'u-cust',
      name: 'Customer One',
      email: 'cust@example.com',
      emailVerified: true,
      role: 'customer',
      locale: 'en',
    },
  ]);
  admin = {
    id: 'u-admin',
    name: 'Admin One',
    email: 'admin-secret@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
  customer = {
    id: 'u-cust',
    name: 'Customer One',
    email: 'cust@example.com',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
  };
});

describe('recordAudit and append-only trigger', () => {
  it('strips passwords, tokens, secrets, and emails recursively and keeps dates', async () => {
    await db.transaction(async (tx) => {
      await recordAudit(tx as unknown as Db, {
        actorId: admin.id,
        action: 'user.update',
        entity: 'user',
        entityId: 'u-cust',
        before: {
          role: 'customer', email: 'old@example.com', user_email: 'old2@example.com',
          password: 'secret-password', password_hash: 'hash-snake', api_key: 'ak-123',
          authorization: 'Bearer xyz', cookie: 'sid=1',
          when: new Date('2027-01-01T00:00:00.000Z'),
          nested: { token: 'tok-123', access_token: 'acc-1', keep: 'ok' },
        },
        after: { role: 'gate', passwordHash: 'hash', refreshToken: 'ref-1', idToken: 'id-1', secret: 's3cr3t' },
      });
    });
    const [row] = await db.select().from(auditLogs);
    expect(row?.before).toEqual({ role: 'customer', when: '2027-01-01T00:00:00.000Z', nested: { keep: 'ok' } });
    expect(row?.after).toEqual({ role: 'gate' });
  });

  it('blocks UPDATE, DELETE, and TRUNCATE on audit_logs at the database level', async () => {
    await db.transaction(async (tx) => {
      await recordAudit(tx as unknown as Db, {
        actorId: admin.id,
        action: 'settings.update',
        entity: 'settings',
        entityId: 'global',
        before: { holdMinutes: 10 },
        after: { holdMinutes: 15 },
      });
    });

    for (const op of [
      () => db.update(auditLogs).set({ action: 'tampered' }).where(eq(auditLogs.entity, 'settings')),
      () => db.delete(auditLogs),
      () => db.execute(sql`TRUNCATE TABLE audit_logs`),
    ]) {
      let err: unknown;
      try {
        await op();
      } catch (e) {
        err = e;
      }
      expect(err).toBeDefined();
      expect(getRootErrorMessage(err)).toMatch(/append-only/i);
    }
    expect(await db.select().from(auditLogs)).toHaveLength(1);
  });
});

describe('listAudit', () => {
  it('enforces admin role and filters by entity without leaking actor email', async () => {
    await db.transaction(async (tx) => {
      await recordAudit(tx as unknown as Db, {
        actorId: admin.id,
        action: 'settings.update',
        entity: 'settings',
        entityId: 'global',
        before: { holdMinutes: 10 },
        after: { holdMinutes: 12 },
      });
      await recordAudit(tx as unknown as Db, {
        actorId: admin.id,
        action: 'user.change_role',
        entity: 'user',
        entityId: customer.id,
        before: { role: 'customer' },
        after: { role: 'gate' },
      });
    });

    expect(await listAudit(db, customer, {})).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await listAudit(db, null, {})).toEqual({ ok: false, error: 'UNAUTHENTICATED' });

    const allRes = await listAudit(db, admin, { page: 1 });
    expect(allRes.ok).toBe(true);
    if (!allRes.ok) return;
    expect(allRes.value.total).toBe(2);
    expect(allRes.value.items[0]?.entity).toBe('user');
    expect(allRes.value.items[0]?.actorName).toBe('Admin One');
    expect(JSON.stringify(allRes.value)).not.toContain('admin-secret@example.com');

    const filtered = await listAudit(db, admin, { entity: 'settings' });
    expect(filtered.ok).toBe(true);
    if (filtered.ok) {
      expect(filtered.value.total).toBe(1);
      expect(filtered.value.items[0]?.action).toBe('settings.update');
    }
  });
});
