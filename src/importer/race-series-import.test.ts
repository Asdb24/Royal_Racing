import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceSeries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const SERIES_HEADER = 'slug,featured_rank,date_rule,anchor_slug,source_url';

function seedBaseDir(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      'pimlico,Pimlico,,US,Maryland,America/New_York,39.354,-76.673,dirt,left,gallop,US,active,1609,https://www.preakness.com',
      'belmont-park,Belmont Park,,US,New York,America/New_York,40.715,-73.722,dirt;turf,left,gallop,US,active,2414,https://www.nyra.com',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'alpha-cup,Alpha Cup,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:00,https://example.com/a',
      'beta-stakes,Beta Stakes,,pimlico,2027-05-15,confirmed,G1,,dirt,1911,false,18:00,https://example.com/b',
      'gamma-classic,Gamma Classic,,belmont-park,2027-06-05,confirmed,G1,,dirt,2414,false,18:00,https://example.com/g',
    ].join('\n') + '\n',
  );
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-series-imp-'));
  seedBaseDir(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('race-series.csv import happy path', () => {
  it('imports metadata idempotently and supports swapping featured_rank values', async () => {
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,1,first-sat-may,,https://example.com/alpha',
      'beta-stakes,2,offset-from-anchor,alpha-cup,https://example.com/beta',
      'gamma-classic,,offset-from-anchor,beta-stakes,https://example.com/gamma',
    ].join('\n') + '\n');
    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    expect(first.files.find((f) => f.file === 'race-series.csv')).toEqual({
      file: 'race-series.csv', added: 3, changed: 0, missing: [],
    });
    const second = await importAll(db, dir, { write: true });
    expect(second.files.find((f) => f.file === 'race-series.csv')).toEqual({
      file: 'race-series.csv', added: 0, changed: 0, missing: [],
    });
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,2,first-sat-may,,https://example.com/alpha',
      'beta-stakes,1,offset-from-anchor,alpha-cup,https://example.com/beta',
      'gamma-classic,,offset-from-anchor,beta-stakes,https://example.com/gamma',
    ].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const bySlug = new Map((await db.select().from(raceSeries)).map((r) => [r.slug, r]));
    expect(bySlug.get('alpha-cup')?.featuredRank).toBe(2);
    expect(bySlug.get('beta-stakes')?.featuredRank).toBe(1);
    expect(bySlug.get('gamma-classic')?.anchorSeriesId).toBe(bySlug.get('beta-stakes')?.id);
  });
});

describe('race-series.csv retire metadata', () => {
  it('reports missing series metadata and clears it when retireMissing=true', async () => {
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,1,first-sat-may,,https://example.com/alpha',
      'beta-stakes,2,,,https://example.com/beta',
    ].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,1,first-sat-may,,https://example.com/alpha',
    ].join('\n') + '\n');
    const blocked = await importAll(db, dir, { write: true });
    expect(blocked.ok).toBe(false);
    expect(blocked.files.find((f) => f.file === 'race-series.csv')?.missing).toEqual(['beta-stakes']);
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);
    const [beta] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'beta-stakes'));
    expect(beta).toMatchObject({ featuredRank: null, dateRule: null, anchorSeriesId: null, sourceUrl: null });
  });

  it('blocks retiring an anchor series while a surviving series depends on it', async () => {
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,1,first-sat-may,,https://example.com/alpha',
      'beta-stakes,2,offset-from-anchor,alpha-cup,https://example.com/beta',
    ].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'beta-stakes,2,offset-from-anchor,alpha-cup,https://example.com/beta',
    ].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true, retireMissing: true })).rejects.toThrow(/alpha-cup/);
  });
});

describe('race-series.csv ref and cycle errors', () => {
  it('rejects unknown slugs, unknown anchors, and anchor cycles (1, 2, 3 nodes)', async () => {
    writeFixtureFile(dir, 'race-series.csv', [SERIES_HEADER, 'no-such-race,1,,,https://example.com/x'].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/no-such-race/);
    writeFixtureFile(dir, 'race-series.csv', [SERIES_HEADER, 'alpha-cup,,offset-from-anchor,ghost-anchor,https://example.com/a'].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/ghost-anchor/);
    writeFixtureFile(dir, 'race-series.csv', [SERIES_HEADER, 'alpha-cup,,offset-from-anchor,alpha-cup,https://example.com/a'].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/alpha-cup/);
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,,offset-from-anchor,beta-stakes,https://example.com/a',
      'beta-stakes,,offset-from-anchor,alpha-cup,https://example.com/b',
    ].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/alpha-cup.*beta-stakes|beta-stakes.*alpha-cup/);
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,,offset-from-anchor,beta-stakes,https://example.com/a',
      'beta-stakes,,offset-from-anchor,gamma-classic,https://example.com/b',
      'gamma-classic,,offset-from-anchor,alpha-cup,https://example.com/g',
    ].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/->/);
  });
});

describe('race-series.csv rank and schema errors', () => {
  it('rejects duplicate featured_rank in CSV and colliding with existing DB row', async () => {
    writeFixtureFile(dir, 'race-series.csv', [
      SERIES_HEADER,
      'alpha-cup,1,,,https://example.com/a',
      'beta-stakes,1,,,https://example.com/b',
    ].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/featured_rank/);
    writeFixtureFile(dir, 'race-series.csv', [SERIES_HEADER, 'alpha-cup,1,,,https://example.com/a'].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeFixtureFile(dir, 'race-series.csv', [SERIES_HEADER, 'beta-stakes,1,,,https://example.com/b'].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true, allowMissing: true })).rejects.toThrow(/featured_rank/);
  });

  it('rejects invalid date_rule, non-positive rank, mismatched anchor, and invalid source_url', async () => {
    const badRows = [
      'alpha-cup,0,,,https://example.com/a',
      'alpha-cup,01,,,https://example.com/a',
      'alpha-cup,2147483648,,,https://example.com/a',
      'alpha-cup,-1,,,https://example.com/a',
      'alpha-cup,1.5,,,https://example.com/a',
      'alpha-cup,,second-sun-may,,https://example.com/a',
      'alpha-cup,,first-sat-may + 1,,https://example.com/a',
      'alpha-cup,,offset-from-anchor,,https://example.com/a',
      'alpha-cup,,first-sat-may,beta-stakes,https://example.com/a',
      'alpha-cup,,,beta-stakes,https://example.com/a',
      'alpha-cup,1,,,not-a-url',
    ];
    for (const row of badRows) {
      writeFixtureFile(dir, 'race-series.csv', [SERIES_HEADER, row].join('\n') + '\n');
      await expect(importAll(db, dir, { write: true }), `expected failure for row: ${row}`).rejects.toThrow();
    }
  });
});
