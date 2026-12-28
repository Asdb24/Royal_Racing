import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './client';
import {
  horseJockeys,
  horseTitles,
  imports,
  jockeys,
  venueEventHorses,
} from './schema';
import { insertSampleEvent, insertSampleHorse, seedSchemaBase } from './schema-test-fixtures';
import { createTestDb } from './testing';

let db: Db;
let venueId: number;

beforeEach(async () => {
  db = await createTestDb();
  const base = await seedSchemaBase(db);
  venueId = base.venueId;
});

describe('catalog schema constraints', () => {
  it('rejects venue events without an http(s) sourceUrl', async () => {
    await expect(insertSampleEvent(db, venueId, { sourceUrl: '' })).rejects.toThrow();
    await expect(insertSampleEvent(db, venueId, { sourceUrl: 'ftp://example.com/a' })).rejects.toThrow();
  });

  it('rejects horses with wins greater than starts, negative counts, or bad sourceUrl', async () => {
    await expect(insertSampleHorse(db, { starts: 3, wins: 4 })).rejects.toThrow();
    await expect(insertSampleHorse(db, { starts: -1, wins: 0 })).rejects.toThrow();
    await expect(insertSampleHorse(db, { starts: 2, wins: -1 })).rejects.toThrow();
    await expect(insertSampleHorse(db, { sourceUrl: '' })).rejects.toThrow();
    await expect(
      db.insert(jockeys).values({
        slug: 'bad-jockey',
        name: 'Bad Jockey',
        country: 'JP',
        noteEn: 'n',
        noteJa: 'n',
        noteVi: 'n',
        sourceUrl: 'javascript:alert(1)',
      }),
    ).rejects.toThrow();
  });

  it('requires recordAsOf when horse is active and allows null when inactive', async () => {
    await expect(
      insertSampleHorse(db, { slug: 'active-no-date', active: true, recordAsOf: null }),
    ).rejects.toThrow();

    const [activeHorse] = await insertSampleHorse(db, {
      slug: 'active-with-date',
      active: true,
      recordAsOf: '2026-12-01',
    }).returning();
    expect(activeHorse!.recordAsOf).toBe('2026-12-01');

    const [inactiveHorse] = await insertSampleHorse(db, {
      slug: 'inactive-no-date',
      active: false,
      recordAsOf: null,
    }).returning();
    expect(inactiveHorse!.recordAsOf).toBeNull();
  });
});

describe('catalog schema relations', () => {
  it('supports joining events, horses, titles, jockeys, and import logs', async () => {
    const [event] = await insertSampleEvent(db, venueId).returning();
    const [horse] = await insertSampleHorse(db).returning();
    const [jockey] = await db
      .insert(jockeys)
      .values({
        slug: 'yutaka-take',
        name: 'Yutaka Take',
        nameJa: '武豊',
        country: 'JP',
        noteEn: 'Champion jockey.',
        noteJa: '名手。',
        noteVi: 'Nài vô địch.',
        sourceUrl: 'https://en.wikipedia.org/wiki/Yutaka_Take',
      })
      .returning();

    await db.insert(venueEventHorses).values({ eventId: event!.id, horseId: horse!.id });
    await db.insert(horseTitles).values({
      horseId: horse!.id,
      titleEn: 'Japanese Triple Crown',
      titleJa: '中央競馬クラシック三冠',
      titleVi: 'Tam quan Nhật Bản',
      year: 2005,
    });
    await db.insert(horseJockeys).values({ horseId: horse!.id, jockeyId: jockey!.id });
    await db.insert(imports).values({
      file: 'venues.csv',
      added: 1,
      changed: 0,
      missing: 0,
      ok: true,
    });

    await expect(
      db.insert(horseTitles).values({
        horseId: horse!.id,
        titleEn: 'Japanese Triple Crown',
        titleJa: '中央競馬クラシック三冠',
        titleVi: 'Tam quan Nhật Bản',
        year: 2005,
      }),
    ).rejects.toThrow();

    const rows = await db.select().from(imports).where(eq(imports.file, 'venues.csv'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ok).toBe(true);
  });
});

describe('catalog schema trilingual text', () => {
  it('stores trilingual summaries on venue events and titles on horse titles', async () => {
    const [event] = await insertSampleEvent(db, venueId).returning();
    expect(event!.summaryEn).toContain('1933');
    expect(event!.summaryJa).toContain('1933');
    expect(event!.summaryVi).toContain('1933');

    const [horse] = await insertSampleHorse(db).returning();
    const [title] = await db
      .insert(horseTitles)
      .values({
        horseId: horse!.id,
        titleEn: 'Horse of the Year',
        titleJa: '年度代表馬',
        titleVi: 'Ngựa của năm',
        year: 2005,
      })
      .returning();
    expect(title!.titleJa).toBe('年度代表馬');
    expect(title!.titleVi).toBe('Ngựa của năm');
  });
});
