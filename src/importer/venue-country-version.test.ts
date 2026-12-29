import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { bumpVersionsAfterCountryChange } from './venue-country-version';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  for (const slug of ['moved', 'stays']) {
    const [venue] = await db.insert(venues).values({
      slug, nameEn: slug, country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35, lng: 139,
      surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA', status: 'active',
      sourceUrl: 'https://example.com',
    } as unknown as typeof venues.$inferInsert).returning();
    await db.insert(raceDays).values((['draft', 'finished'] as const).map((status, i) => ({
      slug: `${slug}-${status}`, venueId: venue!.id, onDate: `2027-05-0${i + 1}`, status,
      firstRaceAt: sql`now()`, dateStatus: 'confirmed',
    })) as unknown as Array<typeof raceDays.$inferInsert>);
  }
});

const versionOf = async (slug: string) =>
  (await db.select({ version: raceDays.version }).from(raceDays).where(eq(raceDays.slug, slug)))[0]!.version;

it('makes open price forms of the moved racecourse out of date, and no others', async () => {
  const before = await versionOf('moved-draft');
  await bumpVersionsAfterCountryChange(db, ['moved']);
  expect(await versionOf('moved-draft')).toBe(before + 1);
  expect(await versionOf('moved-finished')).toBe(before);
  expect(await versionOf('stays-draft')).toBe(before);
  await bumpVersionsAfterCountryChange(db, []);
  expect(await versionOf('stays-draft')).toBe(before);
});
