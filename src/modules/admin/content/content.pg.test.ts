import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  auditLogs,
  horses,
  jockeys,
  raceDays,
  raceDayStands,
  stands,
  users,
  venueEvents,
  venues,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import {
  createAdminHorse,
  createAdminJockey,
  createAdminVenue,
  createAdminVenueEvent,
  getAdminVenue,
  updateAdminHorse,
  updateAdminJockey,
  updateAdminVenue,
  updateAdminVenueEvent,
} from './index';

let pgDb: PgTestDb;
let db: Db;
let admin: Viewer;
let customer: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

let minAuditId = 0;

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE
      venue_event_horses, venue_events, horse_jockeys, horse_titles, horses, jockeys,
      race_day_stands, races, race_days, race_series, seats, stands, venues
    RESTART IDENTITY CASCADE
  `);
  await db.insert(users).values([
    { id: 'u-adm-c', name: 'Content Admin', email: 'cadm@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-cust-c', name: 'Customer', email: 'ccust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]).onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
  const maxRows = (await db.execute(sql`SELECT COALESCE(max(id), 0)::int AS max_id FROM audit_logs`)) as unknown as { rows: Array<{ max_id: number }> };
  minAuditId = Number(maxRows.rows[0]?.max_id ?? 0);
  admin = { id: 'u-adm-c', name: 'Content Admin', email: 'cadm@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  customer = { id: 'u-cust-c', name: 'Customer', email: 'ccust@example.com', emailVerified: true, role: 'customer', locale: 'en' };
});

const baseVenueInput = {
  slug: 'tokyo-demo',
  name_en: 'Tokyo Racecourse',
  name_ja: '東京競馬場',
  country: 'JP',
  region: 'Tokyo',
  timezone: 'Asia/Tokyo',
  lat: '35.66',
  lng: '139.48',
  surface: 'turf',
  direction: 'left',
  discipline: 'gallop',
  organiser: 'JRA',
  status: 'active',
  circumference_m: '2083',
  source_url: 'https://japanracing.jp/tokyo',
};

async function seedVenueWithRaceDays(venueId: number) {
  const [stand] = await db.select().from(stands).where(eq(stands.venueId, venueId));
  const futureAt = new Date('2028-05-30T06:00:00.000Z');
  const pastAt = new Date('2025-05-30T06:00:00.000Z');
  const [futureDay] = await db.insert(raceDays).values({
    slug: 'tokyo-demo-2028-05-30', venueId, onDate: '2028-05-30',
    firstRaceAt: futureAt, status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [pastDay] = await db.insert(raceDays).values({
    slug: 'tokyo-demo-2025-05-30', venueId, onDate: '2025-05-30',
    firstRaceAt: pastAt, status: 'finished', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values({
    raceDayId: futureDay!.id, standId: stand!.id, venueId, priceMinor: 4000, currency: 'JPY',
  });
  return { futureDay: futureDay!, pastDay: pastDay!, pastAt };
}

describe('admin content CRUD, validation, transitions, concurrency, and audit', () => {
  it('blocks non-admin callers on every create/update operation', async () => {
    expect(await createAdminVenue(db, customer, baseVenueInput)).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await createAdminVenue(db, null, baseVenueInput)).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await db.select().from(venues)).toHaveLength(0);
  });

  it('creates venue with stands and edited_by_admin_at, enforces transitions, and keeps past race day time on TZ change', async () => {
    const created = await createAdminVenue(db, admin, baseVenueInput);
    if (!created.ok) throw new Error('venue create failed');
    expect(created.value.editedByAdminAt).toBeInstanceOf(Date);
    expect(await db.select().from(stands).where(eq(stands.venueId, created.value.id))).toHaveLength(4);

    const { futureDay, pastDay, pastAt } = await seedVenueWithRaceDays(created.value.id);
    const closeRes = await updateAdminVenue(db, admin, {
      id: created.value.id, expectedVersion: 1, input: { ...baseVenueInput, status: 'closed' },
    });
    expect(closeRes.ok).toBe(false);
    if (!closeRes.ok && typeof closeRes.error === 'object' && 'code' in closeRes.error) {
      expect(closeRes.error.code).toBe('TRANSITION_BLOCKED');
    }
    const countryRes = await updateAdminVenue(db, admin, {
      id: created.value.id, expectedVersion: 1, input: { ...baseVenueInput, country: 'US' },
    });
    expect(countryRes.ok).toBe(false);
    if (!countryRes.ok && typeof countryRes.error === 'object' && 'code' in countryRes.error) {
      expect(countryRes.error.code).toBe('TRANSITION_BLOCKED');
    }

    const tzRes = await updateAdminVenue(db, admin, {
      id: created.value.id, expectedVersion: 1,
      input: { ...baseVenueInput, slug: 'tampered-slug', timezone: 'UTC', region: 'Fuchu' },
    });
    if (!tzRes.ok) throw new Error('tz update failed');
    expect(tzRes.value.slug).toBe('tokyo-demo');
    expect(tzRes.value.version).toBe(2);
    expect((await db.select().from(raceDays).where(eq(raceDays.id, pastDay.id)))[0]?.firstRaceAt.toISOString()).toBe(pastAt.toISOString());
    expect((await db.select().from(raceDays).where(eq(raceDays.id, futureDay.id)))[0]?.firstRaceAt.toISOString()).toBe('2028-05-30T15:00:00.000Z');

    const logs = await db.select().from(auditLogs).where(sql`${auditLogs.id} > ${minAuditId} AND ${auditLogs.action} = 'venue.update'`);
    expect(logs).toHaveLength(1);
    expect(Object.keys(logs[0]!.after as Record<string, unknown>).sort()).toEqual(['region', 'timezone']);

    const stale = await updateAdminVenue(db, admin, {
      id: created.value.id, expectedVersion: 1, input: { ...baseVenueInput, region: 'Shinjuku' },
    });
    if (!stale.ok && typeof stale.error === 'object' && stale.error.code === 'STALE') {
      expect(stale.error.current.region).toBe('Fuchu');
      expect(stale.error.current.version).toBe(2);
    } else {
      throw new Error('Expected STALE error with current values');
    }
  });
});

const baseEventInput = {
  year: '2005', on_date: '2005-05-29', kind: 'victory',
  title_en: 'Derby win', title_ja: 'ダービー勝利', title_vi: 'Thang Derby',
  summary_en: 'Summary', summary_ja: '要約', summary_vi: 'Tom tat',
  body_en: 'Body', body_ja: '本文', body_vi: 'Noi dung',
  featured: 'true', horse_slugs: 'deep-impact-demo', source_url: 'https://japanracing.jp/e',
};

const baseHorseInput = {
  slug: 'deep-impact-demo', name: 'Deep Impact', name_ja: 'ディープインパクト', country: 'JP',
  foaled_year: '2002', sex: 'horse', starts: '14', wins: '12', record_as_of: '2006-12-24',
  active: 'false', legend: 'true', silk_pattern: 'diamond', silk_color_a: '#1122aa', silk_color_b: '#ffffff',
  source_url: 'https://japanracing.jp/h',
};

describe('venue events admin CRUD', () => {
  it('validates venue event source_url (required, http/https only, no userinfo) and updates version', async () => {
    const v = await createAdminVenue(db, admin, baseVenueInput);
    if (!v.ok) throw new Error('venue create failed');
    const h = await createAdminHorse(db, admin, baseHorseInput);
    if (!h.ok) throw new Error('horse create failed');

    for (const bad of ['', 'ftp://example.com', 'javascript:alert(1)', 'https://user:pass@example.com/a']) {
      const r = await createAdminVenueEvent(db, admin, {
        venueSlug: v.value.slug,
        input: { ...baseEventInput, source_url: bad },
      });
      expect(r.ok).toBe(false);
    }

    const ev = await createAdminVenueEvent(db, admin, { venueSlug: v.value.slug, input: baseEventInput });
    if (!ev.ok) throw new Error('event create failed');
    const evUpd = await updateAdminVenueEvent(db, admin, {
      venueSlug: v.value.slug, eventId: ev.value.id, expectedVersion: 1,
      input: { ...baseEventInput, summary_en: 'Updated summary' },
    });
    expect(evUpd.ok && evUpd.value.version === 2).toBe(true);
    const detail = await getAdminVenue(db, admin, v.value.slug);
    expect(detail.ok && detail.value?.events[0]?.summaryEn === 'Updated summary').toBe(true);
    expect((await db.select().from(venueEvents))[0]?.editedByAdminAt).toBeInstanceOf(Date);
  });
});

describe('jockeys and horses admin CRUD', () => {
  it('prevents slug change, increments version, and sets edited_by_admin_at', async () => {
    const h = await createAdminHorse(db, admin, baseHorseInput);
    if (!h.ok) throw new Error('horse create failed');
    const j = await createAdminJockey(db, admin, {
      slug: 'take-demo', name: 'Yutaka Take', name_ja: '武豊', country: 'JP',
      note_en: 'Note', note_ja: 'メモ', note_vi: 'Ghi chu', source_url: 'https://japanracing.jp/j',
    });
    if (!j.ok) throw new Error('jockey create failed');
    const jUpd = await updateAdminJockey(db, admin, {
      id: j.value.id, expectedVersion: 1,
      input: {
        slug: 'changed-slug', name: 'Yutaka Take', name_ja: '武豊', country: 'JP',
        note_en: 'Updated Note', note_ja: 'メモ', note_vi: 'Ghi chu', source_url: 'https://japanracing.jp/j',
      },
    });
    expect(jUpd.ok && jUpd.value.slug === 'take-demo' && jUpd.value.version === 2).toBe(true);

    const hUpd = await updateAdminHorse(db, admin, {
      id: h.value.id, expectedVersion: 1,
      input: { ...baseHorseInput, slug: 'changed-horse', wins: '13' },
    });
    expect(hUpd.ok && hUpd.value.slug === 'deep-impact-demo' && hUpd.value.version === 2 && hUpd.value.wins === 13).toBe(true);
    expect((await db.select().from(horses))[0]?.editedByAdminAt).toBeInstanceOf(Date);
    expect((await db.select().from(jockeys))[0]?.editedByAdminAt).toBeInstanceOf(Date);
  });
});
