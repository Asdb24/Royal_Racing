import path from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { listRaces, parseSeasonFilters, type RaceWhen } from './index';

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');

let db: Db;
let client: PGlite;

beforeAll(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
}, 30_000);

describe('parseSeasonFilters when parameter', () => {
  it('defaults to upcoming and accepts only all (case-insensitive)', () => {
    expect(parseSeasonFilters({}).when).toBe('upcoming');
    expect(parseSeasonFilters({ when: 'all' }).when).toBe('all');
    expect(parseSeasonFilters({ when: ' ALL ' }).when).toBe('all');
    expect(parseSeasonFilters({ when: ['all', 'upcoming'] }).when).toBe('all');
    expect(parseSeasonFilters({ when: 'upcoming' }).when).toBe('upcoming');
    expect(parseSeasonFilters({ when: 'past' }).when).toBe('upcoming');
    expect(parseSeasonFilters({ when: 'invalid' }).when).toBe('upcoming');
  });
});

describe('listRaces when=upcoming vs when=all', () => {
  const midSeasonNow = new Date('2027-05-01T20:00:00Z');

  it('includes past and upcoming current-season races when when=all, excludes past when upcoming', async () => {
    const upcomingDefault = await listRaces(db, { q: 'keio hai spring cup', page: 1 }, { now: midSeasonNow });
    expect(upcomingDefault.total).toBe(0);

    const upcomingInvalid = await listRaces(
      db,
      { q: 'keio hai spring cup', page: 1, when: 'weird' as RaceWhen },
      { now: midSeasonNow },
    );
    expect(upcomingInvalid.total).toBe(0);

    const allSeason = await listRaces(db, { page: 1, when: 'all' }, { now: midSeasonNow });
    expect(allSeason.total).toBe(1197);
    expect(allSeason.items.some((r) => r.slug === 'nakayama-kimpai')).toBe(true);

    const mayAll = await listRaces(db, { month: 5, page: 1, when: 'all' }, { now: midSeasonNow });
    const mayAllKeio = await listRaces(
      db,
      { month: 5, q: 'keio hai spring cup', page: 1, when: 'all' },
      { now: midSeasonNow },
    );
    const mayAllTokyo = await listRaces(
      db,
      { month: 5, q: 'tokyo yushun', page: 1, when: 'all' },
      { now: midSeasonNow },
    );
    expect(mayAll.total).toBeGreaterThan(0);
    expect(mayAllKeio.items.map((r) => r.slug)).toContain('keio-hai-spring-cup');
    expect(mayAllTokyo.items.map((r) => r.slug)).toContain('tokyo-yushun');
  });

  it('hides draft and keeps cancelled visible with status when when=all', async () => {
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.slug, 'nakayama-2027-01-04'));
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    try {
      const draftRes = await listRaces(db, { q: 'nakayama kimpai', page: 1, when: 'all' }, { now: midSeasonNow });
      expect(draftRes.total).toBe(0);

      const cancelRes = await listRaces(db, { q: 'tokyo yushun', page: 1, when: 'all' }, { now: midSeasonNow });
      const derby = cancelRes.items.find((r) => r.slug === 'tokyo-yushun');
      expect(derby?.status).toBe('cancelled');
    } finally {
      await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.slug, 'nakayama-2027-01-04'));
      await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    }
  });
});

describe('listRaces when=all season boundary and pagination', () => {
  it('excludes prior seasons when DB has past, current, and future seasons', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const [series] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'tokyo-yushun'));
    const [day26] = await db
      .insert(raceDays)
      .values({
        slug: 'tokyo-2026-05-31',
        venueId: tokyo!.id,
        onDate: '2026-05-31',
        firstRaceAt: new Date('2026-05-31T01:00:00Z'),
        timeEstimated: true,
        status: 'finished',
        dateStatus: 'confirmed',
      })
      .returning();
    const [day28] = await db
      .insert(raceDays)
      .values({
        slug: 'tokyo-2028-05-28',
        venueId: tokyo!.id,
        onDate: '2028-05-28',
        firstRaceAt: new Date('2028-05-28T01:00:00Z'),
        timeEstimated: true,
        status: 'on_sale',
        dateStatus: 'tentative',
      })
      .returning();
    await db.insert(races).values([
      {
        seriesId: series!.id, raceDayId: day26!.id, season: 2026,
        grade: 'G1', obstacle: false, distanceM: 2400, surface: 'turf',
        sourceGroup: 'jra-graded', sourceUrl: 'https://jra.jp/2026',
      },
      {
        seriesId: series!.id, raceDayId: day28!.id, season: 2028,
        grade: 'G1', obstacle: false, distanceM: 2400, surface: 'turf',
        sourceGroup: 'jra-graded', sourceUrl: 'https://jra.jp/2028',
      },
    ]);
    try {
      const res = await listRaces(
        db,
        { q: 'tokyo yushun', page: 1, when: 'all' },
        { now: new Date('2027-06-15T00:00:00Z') },
      );
      expect(res.items.map((r) => r.season)).toEqual([2027, 2028]);
    } finally {
      await db.delete(races).where(eq(races.raceDayId, day26!.id));
      await db.delete(raceDays).where(eq(raceDays.id, day26!.id));
      await db.delete(races).where(eq(races.raceDayId, day28!.id));
      await db.delete(raceDays).where(eq(raceDays.id, day28!.id));
    }
  });
});

describe('listRaces when=all single-query pagination', () => {
  const midSeasonNow = new Date('2027-05-01T20:00:00Z');

  it('uses a single SQL query per normal page and paginates deterministically without duplicates', async () => {
    const spy = vi.spyOn(client, 'query');
    const p1 = await listRaces(db, { page: 1, when: 'all' }, { now: midSeasonNow });
    expect(spy.mock.calls.length).toBe(1);
    spy.mockClear();

    const p2 = await listRaces(db, { page: 2, when: 'all' }, { now: midSeasonNow });
    expect(spy.mock.calls.length).toBe(1);
    spy.mockClear();

    const clamped = await listRaces(db, { page: 999, when: 'all' }, { now: midSeasonNow });
    expect(spy.mock.calls.length).toBe(1);
    spy.mockClear();

    const emptyClamped = await listRaces(db, { q: 'no-such-race-xyz', page: 999, when: 'all' }, { now: midSeasonNow });
    expect(spy.mock.calls.length).toBe(1);
    spy.mockRestore();

    expect(p1.total).toBe(1197);
    expect(p2.page).toBe(2);
    expect(p1.items.every((i) => i.startsAt === null || i.startsAt instanceof Date)).toBe(true);
    const seen = new Set(p1.items.map((i) => i.id));
    for (const item of p2.items) expect(seen.has(item.id)).toBe(false);

    expect(clamped.page).toBe(Math.ceil(1197 / 24));
    expect(clamped.total).toBe(1197);
    expect(clamped.items.length).toBe(1197 % 24);
    expect(emptyClamped).toEqual({ items: [], total: 0, page: 1, pages: 1 });
  });
});
