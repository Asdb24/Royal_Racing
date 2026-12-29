import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from '@/importer/test-fixtures';
import { listFeaturedRaceDays } from './featured';

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-featured-'));
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'custom-early,Custom Early,カスタム1,tokyo,2027-04-04,confirmed,G1,,turf,2000,false,15:40,https://jra.jp/1',
      'custom-late,Custom Late,カスタム2,tokyo,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2',
      'unfeatured-race,Unfeatured,非注目,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/3',
    ].join('\n') + '\n',
  );
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('listFeaturedRaceDays (data-driven)', () => {
  it('returns empty array when no race_series has featuredRank', async () => {
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    expect(await listFeaturedRaceDays(db, { now: new Date('2027-01-01T00:00:00Z') })).toEqual([]);
  });

  it('returns arbitrary series ordered by featuredRank', async () => {
    writeFixtureFile(
      dir,
      'race-series.csv',
      [
        'slug,featured_rank,date_rule,anchor_slug,source_url',
        'custom-late,1,,,https://jra.jp/2',
        'custom-early,2,,,https://jra.jp/1',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const featured = await listFeaturedRaceDays(db, { now: new Date('2027-01-01T00:00:00Z') });
    expect(featured.map((f) => f.raceSlug)).toEqual(['custom-late', 'custom-early']);
  });

  it('M2: excludes closed/suspended venues, closed/finished days, and 0-stand days, and includes venue.status', async () => {
    writeFixtureFile(
      dir,
      'race-series.csv',
      [
        'slug,featured_rank,date_rule,anchor_slug,source_url',
        'custom-late,1,,,https://jra.jp/2',
        'custom-early,2,,,https://jra.jp/1',
        'unfeatured-race,3,,,https://jra.jp/3',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [earlyDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-04-04'));
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, earlyDay!.id));
    const [unfeaturedDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    await db.delete(raceDayStands).where(eq(raceDayStands.raceDayId, unfeaturedDay!.id));

    const now = new Date('2027-01-01T00:00:00Z');
    const featured = await listFeaturedRaceDays(db, { now });
    expect(featured.map((f) => f.raceSlug)).toEqual(['custom-late']);
    expect(featured[0]?.venue.status).toBe('active');

    await db.update(venues).set({ status: 'suspended' }).where(eq(venues.slug, 'tokyo'));
    expect(await listFeaturedRaceDays(db, { now })).toEqual([]);
  });
});
