import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { createTestDbWithClient } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { getRaceDay, listFeaturedRaceDays, listRaces } from './index';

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

describe('race-days search and pagination', () => {
  it('finds races by English or Japanese name case-insensitively', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const enRes = await listRaces(db, { q: 'yushun', page: 1 }, { now });
    expect(enRes.items.map((r) => r.slug)).toContain('tokyo-yushun');

    const jaRes = await listRaces(db, { q: 'フェアリーステークス', page: 1 }, { now });
    expect(jaRes.items.map((r) => r.slug)).toContain('fairy-stakes');
  });

  it('escapes %, _, and backslash in search query', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    expect((await listRaces(db, { q: '100%', page: 1 }, { now })).total).toBe(0);
    expect((await listRaces(db, { q: 'tokyo_yushun', page: 1 }, { now })).total).toBe(0);
    expect((await listRaces(db, { q: '\\', page: 1 }, { now })).total).toBe(0);
  });

  it('clamps out-of-range page to last page for the full 1197-race season', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const first = await listRaces(db, { page: 1 }, { now });
    const clamped = await listRaces(db, { page: 999 }, { now });
    expect(first.total).toBe(1197);
    expect(clamped.page).toBe(first.pages);
    expect(first.pages).toBe(Math.ceil(1197 / 24));
  });

  it('returns empty page 1 cleanly when no races match', async () => {
    const res = await listRaces(
      db,
      { q: 'zzzz-none', page: 5 },
      { now: new Date('2027-01-01T00:00:00Z') },
    );
    expect(res).toEqual({ items: [], total: 0, page: 1, pages: 1 });
  });

  it('filters out past races by venue timezone including when month is specified', async () => {
    const now = new Date('2027-05-01T20:00:00Z');
    const derby = await listRaces(db, { q: 'kentucky derby', page: 1 }, { now });
    expect(derby.items.map((r) => r.slug)).toContain('kentucky-derby');

    const keio = await listRaces(db, { q: 'keio hai spring cup', page: 1 }, { now });
    expect(keio.total).toBe(0);

    const mayPast = await listRaces(db, { month: 5, q: 'keio hai spring cup', page: 1 }, { now });
    expect(mayPast.total).toBe(0);

    const mayFuture = await listRaces(db, { month: 5, q: 'tokyo yushun', page: 1 }, { now });
    expect(mayFuture.items.map((r) => r.slug)).toContain('tokyo-yushun');
  });
});

describe('race-days details and query counts', () => {
  it('runs listRaces in at most 2 SQL queries', async () => {
    const spy = vi.spyOn(client, 'query');
    await listRaces(db, { country: 'JP', page: 1 }, { now: new Date('2027-01-01T00:00:00Z') });
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    spy.mockRestore();
  });

  it('preserves race dateStatus while exposing confirmed raceDayDateStatus on mixed day', async () => {
    const res = await listRaces(
      db,
      { q: 'kikuka sho', page: 1 },
      { now: new Date('2027-01-01T00:00:00Z') },
    );
    const kikuka = res.items.find((r) => r.slug === 'kikuka-sho');
    expect(kikuka?.raceDaySlug).toBe('kyoto-2027-10-24');
    expect(kikuka?.dateStatus).toBe('confirmed');
    expect(kikuka?.raceDayDateStatus).toBe('confirmed');

    const hagiRes = await listRaces(
      db,
      { q: 'hagi stakes', page: 1 },
      { now: new Date('2027-01-01T00:00:00Z') },
    );
    const hagi = hagiRes.items.find((r) => r.slug === 'hagi-stakes');
    expect(hagi?.raceDaySlug).toBe('kyoto-2027-10-24');
    expect(hagi?.dateStatus).toBe('tentative');
    expect(hagi?.raceDayDateStatus).toBe('confirmed');
  });

  it('returns the 4 featured race days ordered by date', async () => {
    const featured = await listFeaturedRaceDays(db, { now: new Date('2027-01-01T00:00:00Z') });
    expect(featured.map((f) => f.raceSlug)).toEqual([
      'kentucky-derby',
      'tokyo-yushun',
      'belmont-stakes',
      'arima-kinen',
    ]);
    expect(featured[0]!.stands.length).toBe(4);
  });

  it('returns race day details in at most 3 SQL queries and null for unknown slug', async () => {
    expect(await getRaceDay(db, 'khong-co')).toBeNull();

    const spy = vi.spyOn(client, 'query');
    const detail = await getRaceDay(db, 'tokyo-2027-05-30');
    expect(spy.mock.calls.length).toBeLessThanOrEqual(3);
    spy.mockRestore();

    expect(detail?.venue.slug).toBe('tokyo');
    expect(detail?.races.map((r) => r.slug)).toContain('tokyo-yushun');
    expect(detail?.stands.length).toBe(4);
  });
});
