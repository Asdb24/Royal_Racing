import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import { auditLogs, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createAuth, type Viewer } from '@/modules/identity';
import { grantAdminByEmail } from './grant';
import { changeRole, listAdminUsers } from './roles';

let db: Db;
let admin1: Viewer;
let customer: Viewer;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values([
    {
      id: 'u-admin-1',
      name: 'Admin One',
      email: 'admin1@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    },
    {
      id: 'u-cust',
      name: 'Customer',
      email: 'cust@example.com',
      emailVerified: true,
      role: 'customer',
      locale: 'en',
    },
    {
      id: 'u-unver',
      name: 'Unverified',
      email: 'unver@example.com',
      emailVerified: false,
      role: 'customer',
      locale: 'en',
    },
  ]);
  admin1 = {
    id: 'u-admin-1',
    name: 'Admin One',
    email: 'admin1@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
  customer = {
    id: 'u-cust',
    name: 'Customer',
    email: 'cust@example.com',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
  };
});

describe('admin role management and last-admin protection', () => {
  it('blocks promoting unverified users and rejects unauthorized callers', async () => {
    expect(await changeRole(db, customer, { userId: 'u-cust', role: 'admin' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await changeRole(db, admin1, { userId: 'u-unver', role: 'admin' })).toEqual({ ok: false, error: 'UNVERIFIED_USER' });
    expect(await changeRole(db, admin1, { userId: 'u-unver', role: 'gate' })).toEqual({ ok: false, error: 'UNVERIFIED_USER' });
    expect(await changeRole(db, admin1, { userId: 'missing', role: 'gate' })).toEqual({ ok: false, error: 'NOT_FOUND' });
  });

  it('rejects stale expectedRole with ROLE_CHANGED and preserves backward compatibility', async () => {
    expect(await changeRole(db, admin1, { userId: 'u-cust', role: 'gate', expectedRole: 'admin' })).toEqual({
      ok: false,
      error: 'ROLE_CHANGED',
    });
    const [unchanged] = await db.select({ role: users.role }).from(users).where(eq(users.id, 'u-cust'));
    expect(unchanged?.role).toBe('customer');
    expect(await db.select().from(auditLogs)).toHaveLength(0);

    expect((await changeRole(db, admin1, { userId: 'u-cust', role: 'gate', expectedRole: 'customer' })).ok).toBe(true);
    expect((await changeRole(db, admin1, { userId: 'u-cust', role: 'customer' })).ok).toBe(true);
    const [finalRow] = await db.select({ role: users.role }).from(users).where(eq(users.id, 'u-cust'));
    expect(finalRow?.role).toBe('customer');
  });

  it('blocks the last admin from self-demoting or deleting their account', async () => {
    expect(await changeRole(db, admin1, { userId: admin1.id, role: 'customer' })).toEqual({ ok: false, error: 'LAST_ADMIN' });
    let deleteErr: unknown;
    try {
      await db.delete(users).where(eq(users.id, admin1.id));
    } catch (e) {
      deleteErr = e;
    }
    expect(getRootErrorMessage(deleteErr)).toMatch(/LAST_ADMIN/);

    expect((await changeRole(db, admin1, { userId: 'u-cust', role: 'admin' })).ok).toBe(true);
    expect((await changeRole(db, admin1, { userId: admin1.id, role: 'customer' })).ok).toBe(true);
    expect(await listAdminUsers(db, admin1, {})).toEqual({ ok: false, error: 'FORBIDDEN' });

    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain('admin1@example.com');
    expect(JSON.stringify(logs)).not.toContain('cust@example.com');
  });

  it('grantAdminByEmail requires existing verified account and logs audit without email', async () => {
    expect(await grantAdminByEmail(db, 'missing@example.com')).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await grantAdminByEmail(db, 'unver@example.com')).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
    expect(await grantAdminByEmail(db, '  CUST@EXAMPLE.COM ')).toEqual({
      ok: true,
      value: { id: 'u-cust', name: 'Customer', role: 'admin', changed: true },
    });
    expect(await grantAdminByEmail(db, 'cust@example.com')).toEqual({
      ok: true,
      value: { id: 'u-cust', name: 'Customer', role: 'admin', changed: false },
    });
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.action).toBe('user.grant_admin_cli');
    expect(logs[0]?.actorId).toBeNull();
    expect(JSON.stringify(logs)).not.toContain('cust@example.com');
  });
});

describe('Better Auth last-admin self-deletion protection', () => {
  it('blocks the last admin from deleting their account via /delete-user', async () => {
    const secret = 'last-admin-delete-secret-0123456789abcd';
    const siteUrl = 'http://localhost:3000';
    const pw = 'StrongPassword123!';
    const email = 'sole-admin@example.com';
    const pending: Promise<void>[] = [];
    const auth = createAuth({
      db, secret, siteUrl,
      mailer: { async send() {} },
      background: (w) => { pending.push(w); },
    });
    const post = (path: string, body: Record<string, unknown>, headers?: HeadersInit) => {
      const h = new Headers(headers);
      h.set('content-type', 'application/json');
      return auth.handler(new Request(`${siteUrl}/api/auth${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) }));
    };

    expect((await post('/sign-up/email', { name: 'Sole Admin', email, password: pw })).status).toBe(200);
    await Promise.all(pending);
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, email));
    expect((await grantAdminByEmail(db, email)).ok).toBe(true);
    await db.delete(users).where(eq(users.id, admin1.id));

    const signIn = await post('/sign-in/email', { email, password: pw });
    expect(signIn.status).toBe(200);
    const cookie = (signIn.headers.getSetCookie?.() ?? []).map((e) => e.split(';')[0]).join('; ');
    const del = await post('/delete-user', { password: pw }, { cookie });
    expect(del.status).toBeGreaterThanOrEqual(400);
    expect((await db.select().from(users).where(eq(users.email, email)))).toHaveLength(1);
  });
});
