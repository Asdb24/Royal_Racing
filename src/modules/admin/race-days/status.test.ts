import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { auditLogs, raceDays, raceDayStands, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { DEFAULT_SETTINGS, updateSettings } from '../settings';
import { setRaceDayGateOpen } from './gate-open';
import { changeRaceDayStatus } from './status';

let db: Db;
let admin: Viewer;
let customer: Viewer;

async function seedDay(opts: {
  status?: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  firstRaceAt?: Date;
  priced?: boolean;
}) {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: `tokyo-${Math.random().toString(36).slice(2, 8)}`,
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
  const [stand] = await db
    .insert(stands)
    .values({
      venueId: venue!.id,
      code: 'finish',
      kind: 'reserved',
      capacity: 10,
      covered: true,
      trackView: 'finish',
    })
    .returning();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: `tokyo-day-${Math.random().toString(36).slice(2, 8)}`,
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: opts.firstRaceAt ?? new Date(Date.now() + 86_400_000 * 30),
      status: opts.status ?? 'draft',
      dateStatus: 'confirmed',
    })
    .returning();
  if (opts.priced !== false) {
    await db.insert(raceDayStands).values({
      raceDayId: day!.id,
      standId: stand!.id,
      venueId: venue!.id,
      priceMinor: 30000,
      currency: 'JPY',
    });
  }
  return { day: day!, stand: stand! };
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values([
    {
      id: 'u-admin',
      name: 'Admin',
      email: 'admin@example.com',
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
  ]);
  admin = {
    id: 'u-admin',
    name: 'Admin',
    email: 'admin@example.com',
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

describe('changeRaceDayStatus', () => {
  it('verifies admin before checking race day existence', async () => {
    expect(
      await changeRaceDayStatus(db, customer, { raceDayId: 999999, from: 'draft', to: 'on_sale' }),
    ).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(
      await changeRaceDayStatus(db, null, { raceDayId: 999999, from: 'draft', to: 'on_sale' }),
    ).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
  });

  it('snapshots refundPolicy on draft -> on_sale and preserves it on reopen', async () => {
    const { day } = await seedDay({ status: 'draft', priced: true });
    const opened = await changeRaceDayStatus(db, admin, { raceDayId: day.id, from: 'draft', to: 'on_sale' });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.refundPolicy).toEqual({ fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 });

    await updateSettings(db, admin, {
      expectedVersion: 1,
      values: { ...DEFAULT_SETTINGS, refundFullHours: 336, refundPartialHours: 96, refundPartialBps: 2500 },
    });
    expect((await changeRaceDayStatus(db, admin, { raceDayId: day.id, from: 'on_sale', to: 'closed' })).ok).toBe(true);
    const reopened = await changeRaceDayStatus(db, admin, { raceDayId: day.id, from: 'closed', to: 'on_sale' });
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      expect(reopened.value.refundPolicy).toEqual({ fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 });
    }
    const logs = await db.select().from(auditLogs);
    expect(logs.some((l) => l.action === 'race_day.status')).toBe(true);
  });

  it('blocks opening sales without prices or past cutoff, and rejects cancelled or stale transitions', async () => {
    const noPrice = await seedDay({ status: 'draft', priced: false });
    expect(await changeRaceDayStatus(db, admin, { raceDayId: noPrice.day.id, from: 'draft', to: 'on_sale' })).toEqual({
      ok: false,
      error: 'NO_PRICES',
    });
    const pastDay = await seedDay({ status: 'draft', firstRaceAt: new Date(Date.now() - 3_600_000), priced: true });
    expect(await changeRaceDayStatus(db, admin, { raceDayId: pastDay.day.id, from: 'draft', to: 'on_sale' })).toEqual({
      ok: false,
      error: 'PAST_CUTOFF',
    });
    const valid = await seedDay({ status: 'draft', priced: true });
    expect(await changeRaceDayStatus(db, admin, { raceDayId: valid.day.id, from: 'draft', to: 'cancelled' })).toEqual({
      ok: false,
      error: 'INVALID_TRANSITION',
    });
    expect(await changeRaceDayStatus(db, admin, { raceDayId: valid.day.id, from: 'on_sale', to: 'closed' })).toEqual({
      ok: false,
      error: 'STALE_STATUS',
    });
    const [unchanged] = await db.select().from(raceDays).where(eq(raceDays.id, valid.day.id));
    expect(unchanged?.status).toBe('draft');
  });
});

describe('changeRaceDayStatus closed -> finished', () => {
  it('rejects closed -> finished before firstRaceAt without writing audit log', async () => {
    const future = await seedDay({
      status: 'closed',
      firstRaceAt: new Date(Date.now() + 86_400_000),
      priced: true,
    });
    const blocked = await changeRaceDayStatus(db, admin, {
      raceDayId: future.day.id,
      from: 'closed',
      to: 'finished',
    });
    expect(blocked).toEqual({ ok: false, error: 'BEFORE_FIRST_RACE' });
    const [stillClosed] = await db.select().from(raceDays).where(eq(raceDays.id, future.day.id));
    expect(stillClosed?.status).toBe('closed');
    expect(await db.select().from(auditLogs)).toHaveLength(0);
  });

  it('closes gate when transitioning closed -> finished after firstRaceAt', async () => {
    const started = await seedDay({
      status: 'closed',
      firstRaceAt: new Date(Date.now() - 60_000),
      priced: true,
    });
    await db.update(raceDays).set({ gateOpen: true }).where(eq(raceDays.id, started.day.id));
    const finished = await changeRaceDayStatus(db, admin, {
      raceDayId: started.day.id,
      from: 'closed',
      to: 'finished',
    });
    expect(finished.ok).toBe(true);
    const [finishedRow] = await db.select().from(raceDays).where(eq(raceDays.id, started.day.id));
    expect(finishedRow?.status).toBe('finished');
    expect(finishedRow?.gateOpen).toBe(false);
    const logs = await db.select().from(auditLogs);
    expect(logs.some((l) => l.action === 'race_day.status' && l.entityId === String(started.day.id))).toBe(true);
  });
});

describe('setRaceDayGateOpen', () => {
  it('enforces admin role first, restricts opening to on_sale/closed, always allows closing, and audits changes', async () => {
    expect(await setRaceDayGateOpen(db, customer, { raceDayId: 999999, gateOpen: true })).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
    expect(await setRaceDayGateOpen(db, null, { raceDayId: 999999, gateOpen: true })).toEqual({
      ok: false,
      error: 'UNAUTHENTICATED',
    });
    expect(await setRaceDayGateOpen(db, admin, { raceDayId: 999999, gateOpen: true })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });

    const draft = await seedDay({ status: 'draft' });
    expect(await setRaceDayGateOpen(db, admin, { raceDayId: draft.day.id, gateOpen: true })).toEqual({
      ok: false,
      error: 'GATE_NOT_ALLOWED',
    });

    const finished = await seedDay({ status: 'finished' });
    await db.update(raceDays).set({ gateOpen: true }).where(eq(raceDays.id, finished.day.id));
    expect(await setRaceDayGateOpen(db, admin, { raceDayId: finished.day.id, gateOpen: true })).toEqual({
      ok: false,
      error: 'GATE_NOT_ALLOWED',
    });
    const closedFinishedGate = await setRaceDayGateOpen(db, admin, { raceDayId: finished.day.id, gateOpen: false });
    expect(closedFinishedGate.ok).toBe(true);

    const onSale = await seedDay({ status: 'on_sale' });
    const opened = await setRaceDayGateOpen(db, admin, { raceDayId: onSale.day.id, gateOpen: true });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.gateOpen).toBe(true);
    expect(opened.value.version).toBe(2);

    const closed = await setRaceDayGateOpen(db, admin, { raceDayId: onSale.day.id, gateOpen: false });
    expect(closed.ok).toBe(true);
    const logs = await db.select().from(auditLogs);
    expect(logs.filter((l) => l.action === 'race_day.gate_open').length).toBe(3);
  });
});
