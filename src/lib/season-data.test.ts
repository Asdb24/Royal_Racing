import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { listRaces } from '@/modules/race-days';
import { queryFilteredVenueCounts } from './season-data';
import { parseSeasonSearchParams } from './season-params';

const DATA_DIR = path.resolve(import.meta.dirname, '../../data');

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
}, 30_000);

describe('season-data venue counts and normalized queries', () => {
  it('matches venue race counts with active country, month, and grade filters', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const allCounts = await queryFilteredVenueCounts(db, { page: 1 }, { now });
    const totalAll = allCounts.reduce((acc, row) => acc + row.raceCount, 0);
    expect(totalAll).toBe(865);

    const jpMayG1 = await queryFilteredVenueCounts(
      db,
      { country: 'JP', month: 5, grade: 'G1', page: 1 },
      { now },
    );
    const tokyo = jpMayG1.find((row) => row.slug === 'tokyo');
    expect(tokyo?.raceCount).toBeGreaterThanOrEqual(1);
    expect(jpMayG1.every((row) => row.raceCount > 0)).toBe(true);
  });

  it('finds Tokyo Yushun from half-width katakana after NFKC normalization', async () => {
    const params = parseSeasonSearchParams({ q: 'ﾀﾞｰﾋﾞｰ' });
    const result = await listRaces(
      db,
      { q: params.q, page: 1 },
      { now: new Date('2027-01-01T00:00:00Z') },
    );
    expect(result.items.map((r) => r.slug)).toContain('tokyo-yushun');
  });

  it('handles wildcards and quotes safely in search', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    for (const raw of ['%', '_', 'a'.repeat(5000)]) {
      const params = parseSeasonSearchParams({ q: raw });
      const res = await listRaces(db, { q: params.q, page: 1 }, { now });
      expect(res.total, `expected 0 matches for ${raw.slice(0, 10)}`).toBe(0);
    }
    for (const quote of ["'", '"']) {
      const res = await listRaces(
        db,
        { q: parseSeasonSearchParams({ q: quote }).q, page: 1 },
        { now },
      );
      expect(res.total).toBeGreaterThan(0);
      expect(
        res.items.every((r) => r.nameEn.includes(quote) || (r.nameJa ?? '').includes(quote)),
      ).toBe(true);
    }
  });

  it('includes past races only when view=all or month is set', async () => {
    const midYear = new Date('2027-06-01T00:00:00Z');
    const upcoming = await queryFilteredVenueCounts(db, { page: 1 }, { now: midYear });
    const full = await queryFilteredVenueCounts(db, { view: 'all', page: 1 }, { now: midYear });
    const upcomingTotal = upcoming.reduce((acc, r) => acc + r.raceCount, 0);
    const fullTotal = full.reduce((acc, r) => acc + r.raceCount, 0);
    expect(upcomingTotal).toBeLessThan(fullTotal);
    expect(fullTotal).toBe(865);
  });
});
