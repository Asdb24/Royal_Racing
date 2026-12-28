import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './client';
import { raceSeries } from './schema';
import { createTestDb } from './testing';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

describe('race_series valid metadata', () => {
  it('accepts featuredRank, dateRule, anchorSeriesId, and sourceUrl', async () => {
    const [anchor] = await db
      .insert(raceSeries)
      .values({ slug: 'anchor-race', nameEn: 'Anchor Race', featuredRank: 1, dateRule: 'first-sat-may', sourceUrl: 'https://example.com/anchor' })
      .returning();
    const [child] = await db
      .insert(raceSeries)
      .values({ slug: 'child-race', nameEn: 'Child Race', featuredRank: 2, dateRule: 'offset-from-anchor', anchorSeriesId: anchor!.id, sourceUrl: 'https://example.com/child' })
      .returning();
    const [oaks] = await db
      .insert(raceSeries)
      .values({ slug: 'day-before-race', nameEn: 'Day Before Race', featuredRank: null, dateRule: 'day-before-first-sat-may', anchorSeriesId: null, sourceUrl: 'https://example.com/oaks' })
      .returning();
    expect(child!.anchorSeriesId).toBe(anchor!.id);
    expect(oaks!.dateRule).toBe('day-before-first-sat-may');
    expect(oaks!.featuredRank).toBeNull();
  });
});

describe('race_series featuredRank and sourceUrl constraints', () => {
  it('rejects duplicate featuredRank, non-positive rank, and invalid sourceUrl', async () => {
    await db.insert(raceSeries).values({ slug: 'first-featured', nameEn: 'First Featured', featuredRank: 1 });
    await expect(db.insert(raceSeries).values({ slug: 'dup-featured', nameEn: 'Dup Featured', featuredRank: 1 })).rejects.toThrow();
    await expect(db.insert(raceSeries).values({ slug: 'zero-featured', nameEn: 'Zero Featured', featuredRank: 0 })).rejects.toThrow();
    await expect(db.insert(raceSeries).values({ slug: 'neg-featured', nameEn: 'Neg Featured', featuredRank: -2 })).rejects.toThrow();
    await expect(db.insert(raceSeries).values({ slug: 'bad-url-series', nameEn: 'Bad URL', sourceUrl: 'ftp://example.com/bad' })).rejects.toThrow();
  });
});

describe('race_series dateRule and anchor constraints', () => {
  it('rejects invalid dateRule, self-anchor, and inconsistent anchorSeriesId', async () => {
    const [base] = await db.insert(raceSeries).values({ slug: 'base-series', nameEn: 'Base Series' }).returning();
    await expect(
      db.execute(sql`INSERT INTO race_series (slug, name_en, date_rule) VALUES ('bad-rule', 'Bad Rule', 'second-sun-may'::date_rule)`),
    ).rejects.toThrow();
    await expect(
      db.insert(raceSeries).values({ slug: 'missing-anchor', nameEn: 'Missing Anchor', dateRule: 'offset-from-anchor', anchorSeriesId: null }),
    ).rejects.toThrow();
    await expect(
      db.insert(raceSeries).values({ slug: 'unexpected-anchor-fixed', nameEn: 'Unexpected Fixed', dateRule: 'first-sat-may', anchorSeriesId: base!.id }),
    ).rejects.toThrow();
    await expect(
      db.insert(raceSeries).values({ slug: 'unexpected-anchor-null', nameEn: 'Unexpected Null', dateRule: null, anchorSeriesId: base!.id }),
    ).rejects.toThrow();
    await expect(
      db.update(raceSeries).set({ dateRule: 'offset-from-anchor', anchorSeriesId: base!.id }).where(sql`${raceSeries.id} = ${base!.id}`),
    ).rejects.toThrow();
  });
});
