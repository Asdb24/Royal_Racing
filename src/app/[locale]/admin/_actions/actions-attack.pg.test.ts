import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { auditLogs, raceDays, raceDayStands, settings, stands, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';

const state: { db: Db | null; viewer: Viewer | null } = { db: null, viewer: null };

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/page-data', () => ({
  revalidateContentTags: vi.fn(),
}));
vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return {
    ...actual,
    db: () => {
      if (!state.db) throw new Error('Test db not initialized');
      return state.db;
    },
  };
});
vi.mock('@/modules/identity', async () => {
  const actual = await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity');
  return {
    ...actual,
    getViewer: async () => state.viewer,
  };
});

import { changeRaceDayStatusAction } from './race-day-status-action';
import { updateStandPricesAction } from './stand-prices-action';
import { saveSettingsAction } from './settings-actions';
import { INITIAL_ADMIN_ACTION_STATE } from './types';
import { changeUserRoleAction } from './users-actions';

let pgDb: PgTestDb;
let db: Db;
let raceDayId = 0;
let standId = 0;

function makeForm(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

async function snapshotDb() {
  const [settingsRows, userRows, dayRows, priceRows, auditRows] = await Promise.all([
    db.select().from(settings).orderBy(settings.key),
    db.select({ id: users.id, role: users.role }).from(users).orderBy(users.id),
    db.select({ id: raceDays.id, status: raceDays.status, version: raceDays.version, refundPolicy: raceDays.refundPolicy }).from(raceDays).orderBy(raceDays.id),
    db.select().from(raceDayStands).orderBy(raceDayStands.id),
    db.select().from(auditLogs).orderBy(auditLogs.id),
  ]);
  return { settingsRows, userRows, dayRows, priceRows, auditRows };
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
  state.db = db;
});

afterAll(async () => {
  await pgDb.drop();
});

async function seedUsersForAttack() {
  await db
    .insert(users)
    .values({
      id: 'u-anchor',
      name: 'Anchor Admin',
      email: 'anchor@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    })
    .onConflictDoUpdate({ target: users.id, set: { role: 'admin' } });
  await db.execute(sql`DELETE FROM users WHERE id <> 'u-anchor'`);
  await db.insert(users).values([
    { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-gate', name: 'Gate', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' },
    { id: 'u-demoted', name: 'Former Admin', email: 'demoted@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]);
}

async function seedRaceDayForAttack() {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo-attack',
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
    .values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' })
    .returning();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-attack-day',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 86_400_000 * 30),
      status: 'draft',
      dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(raceDayStands).values({
    raceDayId: day!.id,
    standId: stand!.id,
    venueId: venue!.id,
    priceMinor: 30000,
    currency: 'JPY',
  });
  raceDayId = day!.id;
  standId = stand!.id;
}

beforeEach(async () => {
  await db.execute(sql`DELETE FROM race_day_stands`);
  await db.execute(sql`DELETE FROM race_days`);
  await db.execute(sql`DELETE FROM stands`);
  await db.execute(sql`DELETE FROM venues`);
  await seedUsersForAttack();
  await seedRaceDayForAttack();
});

const attackers: Array<{ label: string; viewer: Viewer | null }> = [
  { label: 'unauthenticated caller', viewer: null },
  {
    label: 'customer account',
    viewer: { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  },
  {
    label: 'gate staff account',
    viewer: { id: 'u-gate', name: 'Gate', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' },
  },
  {
    label: 'recently demoted admin with stale admin session',
    viewer: { id: 'u-demoted', name: 'Former Admin', email: 'demoted@example.com', emailVerified: true, role: 'admin', locale: 'en' },
  },
];

describe('admin Server Action authorization attack matrix', () => {
  it.each(attackers)('rejects every Server Action and writes nothing for $label', async ({ viewer }) => {
    state.viewer = viewer;
    const before = await snapshotDb();

    const sRes = await saveSettingsAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({
        locale: 'en',
        version: '1',
        holdMinutes: '99',
        holdExtensions: '9',
        ticketsPerDay: '19',
        salesCloseMinutes: '1',
        ballotClaimHours: '48',
        refundFullHours: '500',
        refundPartialHours: '100',
        refundPartialPercent: '10',
      }),
    );
    expect(sRes.status).toBe('error');

    const rRes = await changeUserRoleAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({ locale: 'en', userId: 'u-cust', role: 'admin' }),
    );
    expect(rRes.status).toBe('error');

    const stRes = await changeRaceDayStatusAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({ locale: 'en', raceDayId: String(raceDayId), slug: 'tokyo-attack-day', from: 'draft', to: 'on_sale' }),
    );
    expect(stRes.status).toBe('error');

    const pRes = await updateStandPricesAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({
        locale: 'en',
        raceDayId: String(raceDayId),
        slug: 'tokyo-attack-day',
        version: '1',
        currency: 'JPY',
        standIds: String(standId),
        [`price_${standId}`]: '99999',
      }),
    );
    expect(pRes.status).toBe('error');

    // Also test with invalid inputs to confirm zero validation oracle leakage.
    const invalidSettings = await saveSettingsAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({ locale: 'en', version: '1', holdMinutes: 'abc' }),
    );
    expect(invalidSettings.status).toBe('error');
    expect(invalidSettings.fieldErrors).toEqual({});

    const after = await snapshotDb();
    expect(after).toEqual(before);

    // Ensure target customer was never elevated.
    const [custRow] = await db.select({ role: users.role }).from(users).where(eq(users.id, 'u-cust'));
    expect(custRow?.role).toBe('customer');
  });
});
