import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import { auditLogs, raceDays, users, venues } from '@/db/schema';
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

async function seedAuditRaceDay(): Promise<number> {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo-audit',
      nameEn: 'Tokyo',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.66,
      lng: 139.48,
      surface: ['turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      sourceUrl: 'https://japanracing.jp/tokyo',
    })
    .returning();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-audit-day',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date('2027-05-30T01:00:00Z'),
      status: 'draft',
      dateStatus: 'confirmed',
    })
    .returning();
  return day!.id;
}

describe('listAudit currency', () => {
  it('batch-resolves venue currency for valid race_day audit rows without leaking emails', async () => {
    const dayId = await seedAuditRaceDay();
    await db.transaction(async (tx) => {
      for (const entityId of [String(dayId), 'not-a-number', '9999999999']) {
        await recordAudit(tx as unknown as Db, {
          actorId: admin.id,
          action: 'race_day.prices',
          entity: 'race_day',
          entityId,
          before: { finish: 3000 },
          after: { finish: 4000 },
        });
      }
      await recordAudit(tx as unknown as Db, {
        actorId: admin.id,
        action: 'settings.update',
        entity: 'settings',
        entityId: 'global',
        before: { holdMinutes: 10 },
        after: { holdMinutes: 15 },
      });
    });

    const res = await listAudit(db, admin, { page: 1 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.items.find((i) => i.entityId === String(dayId))?.currency).toBe('JPY');
    expect(res.value.items.find((i) => i.entityId === 'not-a-number')?.currency).toBeUndefined();
    expect(res.value.items.find((i) => i.entityId === '9999999999')?.currency).toBeUndefined();
    expect(res.value.items.find((i) => i.entity === 'settings')?.currency).toBeUndefined();
    expect(JSON.stringify(res.value)).not.toContain('admin-secret@example.com');
  });
});
