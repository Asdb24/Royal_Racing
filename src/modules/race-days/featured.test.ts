import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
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
});
