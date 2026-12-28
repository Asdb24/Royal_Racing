import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './client';
import { insertSampleDay, insertSampleEvent, insertSampleHorse, seedSchemaBase } from './schema-test-fixtures';
import { createTestDb } from './testing';

let db: Db;
let jpVenueId: number;
let jpStandId: number;
let jpDayId: number;
let usVenueId: number;
let usStandId: number;
let usDayId: number;
let seriesId: number;

async function expectSqlRejects(statement: ReturnType<typeof sql>, pattern?: RegExp): Promise<void> {
  let caught: unknown;
  try {
    await db.execute(statement);
  } catch (err) {
    caught = err;
  }
  expect(caught, 'expected raw SQL statement to be rejected by PostgreSQL').toBeDefined();
  if (pattern) {
    const msg = caught instanceof Error ? `${caught.message} ${String(caught.cause ?? '')}` : String(caught);
    expect(msg).toMatch(pattern);
  }
}

beforeEach(async () => {
  db = await createTestDb();
  const base = await seedSchemaBase(db);
  jpVenueId = base.venueId;
  jpStandId = base.standId;
  seriesId = base.seriesId;
  const jpDay = await insertSampleDay(db, jpVenueId, '2027-05-30', 'tokyo-2027-05-30');
  jpDayId = jpDay.id;

  const usVenueRows = await db.execute(sql`
    INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
    VALUES ('churchill-downs', 'Churchill Downs', 'US', 'Kentucky', 'America/Kentucky/Louisville', 38.2029, -85.7700, ARRAY['dirt','turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'US', 'active', 'https://www.kentuckyderby.com')
    RETURNING id
  `);
  usVenueId = Number((usVenueRows as unknown as { rows: Array<{ id: number }> }).rows[0]!.id);
  const usStandRows = await db.execute(sql`
    INSERT INTO stands (venue_id, code, kind, capacity, covered, track_view)
    VALUES (${usVenueId}, 'finish', 'reserved', 180, true, 'finish')
    RETURNING id
  `);
  usStandId = Number((usStandRows as unknown as { rows: Array<{ id: number }> }).rows[0]!.id);
  const usDay = await insertSampleDay(db, usVenueId, '2027-05-01', 'churchill-2027-05-01');
  usDayId = usDay.id;
});

describe('race_day_stands composite foreign keys', () => {
  it('rejects attaching a stand from another venue to a race day', async () => {
    await expectSqlRejects(
      sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${jpDayId}, ${usStandId}, ${jpVenueId}, 10000, 'JPY')`,
      /race_day_stands_stand_venue_fk|foreign key/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${jpDayId}, ${usStandId}, ${usVenueId}, 10000, 'USD')`,
      /race_day_stands_race_day_venue_fk|foreign key/i,
    );
  });

  it('rejects currency mismatch with the venue country', async () => {
    await expectSqlRejects(
      sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${jpDayId}, ${jpStandId}, ${jpVenueId}, 10000, 'USD')`,
      /race_day_stands_venue_currency_fk|foreign key/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${usDayId}, ${usStandId}, ${usVenueId}, 10000, 'JPY')`,
      /race_day_stands_venue_currency_fk|foreign key/i,
    );
  });

  it('accepts matching venue, stand, race day, and currency', async () => {
    await db.execute(sql`
      INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency)
      VALUES (${jpDayId}, ${jpStandId}, ${jpVenueId}, 10000, 'JPY'),
             (${usDayId}, ${usStandId}, ${usVenueId}, 10000, 'USD')
    `);
  });
});

describe('venue coordinates, surface array, and URL checks', () => {
  it('rejects out-of-range or NaN lat/lng values', async () => {
    for (const [slug, lat, lng] of [
      ['lat-high', sql`91`, sql`0`],
      ['lat-low', sql`-91`, sql`0`],
      ['lat-nan', sql`'NaN'::float8`, sql`0`],
      ['lng-high', sql`0`, sql`181`],
      ['lng-low', sql`0`, sql`-181`],
      ['lng-nan', sql`0`, sql`'NaN'::float8`],
    ] as const) {
      await expectSqlRejects(
        sql`INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
            VALUES (${slug}, 'Test', 'JP', 'Tokyo', 'Asia/Tokyo', ${lat}, ${lng}, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com')`,
        /venues_(lat|lng)_range|check/i,
      );
    }
  });

  it('rejects empty, null-element, and duplicate venue surfaces', async () => {
    for (const [slug, expr] of [
      ['surf-empty', sql`ARRAY[]::venue_surface[]`],
      ['surf-null', sql`ARRAY[NULL::venue_surface]`],
      ['surf-null-mix', sql`ARRAY['dirt'::venue_surface, NULL::venue_surface]`],
      ['surf-dup-2', sql`ARRAY['dirt'::venue_surface, 'dirt'::venue_surface]`],
      ['surf-dup-3', sql`ARRAY['dirt'::venue_surface, 'turf'::venue_surface, 'dirt'::venue_surface]`],
    ] as const) {
      await expectSqlRejects(
        sql`INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
            VALUES (${slug}, 'Test', 'JP', 'Tokyo', 'Asia/Tokyo', 35, 139, ${expr}, 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com')`,
        /venues_surface_non_empty|check/i,
      );
    }
  });

  it('rejects source_url without host or containing spaces', async () => {
    for (const [idx, url] of ['http://', 'https://', 'https://bad url', 'ftp://example.com'].entries()) {
      await expectSqlRejects(
        sql`INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
            VALUES (${`bad-url-${idx}`}, 'Test', 'JP', 'Tokyo', 'Asia/Tokyo', 35, 139, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', ${url})`,
        /venues_source_url_http|check/i,
      );
    }
  });
});

describe('non-empty text constraints across tables', () => {
  it('rejects blank slugs and names on venues, stands, race_series, and race_days', async () => {
    await expectSqlRejects(
      sql`INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
          VALUES ('   ', 'Name', 'JP', 'Tokyo', 'Asia/Tokyo', 35, 139, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com')`,
      /venues_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
          VALUES ('blank-name', '  ', 'JP', 'Tokyo', 'Asia/Tokyo', 35, 139, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com')`,
      /venues_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO stands (venue_id, code, kind, capacity, covered, track_view) VALUES (${jpVenueId}, 'bend', 'reserved', 180, false, '')`,
      /stands_track_view_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO race_series (slug, name_en) VALUES ('', 'Series')`,
      /race_series_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO race_series (slug, name_en) VALUES ('ok-slug', '   ')`,
      /race_series_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO race_days (slug, venue_id, on_date, first_race_at, date_status) VALUES ('  ', ${jpVenueId}, '2027-07-01', '2027-07-01T01:00:00Z', 'confirmed')`,
      /race_days_slug_non_empty/i,
    );
  });

  it('rejects blank fields on horses, horse_titles, jockeys, venue_events, and imports', async () => {
    const [horse] = await insertSampleHorse(db).returning();
    await expectSqlRejects(
      sql`INSERT INTO horses (slug, name, country, foaled_year, sex, starts, wins, active, legend, silk_pattern, silk_color_a, silk_color_b, source_url)
          VALUES ('', 'Valid', 'JP', 2002, 'horse', 1, 0, false, false, 'diamond', '#112233', '#445566', 'https://example.com')`,
      /horses_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO horse_titles (horse_id, title_en, title_ja, title_vi, year) VALUES (${horse!.id}, 'En', '   ', 'Vi', 2005)`,
      /horse_titles_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO jockeys (slug, name, country, note_en, note_ja, note_vi, source_url) VALUES ('j-bad', '   ', 'JP', 'e', 'j', 'v', 'https://example.com')`,
      /jockeys_text_non_empty/i,
    );
    await insertSampleEvent(db, jpVenueId);
    await expectSqlRejects(
      sql`INSERT INTO venue_events (venue_id, year, kind, title_en, title_ja, title_vi, summary_en, summary_ja, summary_vi, body_en, body_ja, body_vi, featured, source_url)
          VALUES (${jpVenueId}, 1950, 'record', '', 'j', 'v', 'se', 'sj', 'sv', 'be', 'bj', 'bv', false, 'https://example.com')`,
      /venue_events_text_non_empty/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO imports (file, added, changed, missing, ok) VALUES ('  ', 0, 0, 0, true)`,
      /imports_file_non_empty/i,
    );
  });
});

describe('horses, races, venue_events, and imports domain checks', () => {
  it('rejects invalid silk hex colors and foaled_year', async () => {
    for (const [idx, color] of ['not-hex', '#fff', '123456', '#GGGGGG', '#1234567'].entries()) {
      await expectSqlRejects(
        sql`INSERT INTO horses (slug, name, country, foaled_year, sex, starts, wins, active, legend, silk_pattern, silk_color_a, silk_color_b, source_url)
            VALUES (${`h-${idx}`}, 'Valid', 'JP', 2002, 'horse', 1, 0, false, false, 'diamond', ${color}, '#445566', 'https://example.com')`,
        /horses_silk_colors_hex/i,
      );
    }
    await expectSqlRejects(
      sql`INSERT INTO horses (slug, name, country, foaled_year, sex, starts, wins, active, legend, silk_pattern, silk_color_a, silk_color_b, source_url)
          VALUES ('h-old', 'Old', 'JP', -500, 'horse', 1, 0, false, false, 'diamond', '#112233', '#445566', 'https://example.com')`,
      /horses_foaled_year_range/i,
    );
  });

  it('rejects negative import counts', async () => {
    for (const [added, changed, missing] of [
      [-1, 0, 0],
      [0, -1, 0],
      [0, 0, -1],
    ] as const) {
      await expectSqlRejects(
        sql`INSERT INTO imports (file, added, changed, missing, ok) VALUES ('venues.csv', ${added}, ${changed}, ${missing}, false)`,
        /imports_counts_non_negative/i,
      );
    }
  });

  it('rejects race obstacle/surface mismatch and venue_event year mismatch', async () => {
    await expectSqlRejects(
      sql`INSERT INTO races (series_id, race_day_id, season, grade, obstacle, distance_m, surface, source_group, source_url)
          VALUES (${seriesId}, ${jpDayId}, 2027, 'G1', true, 2400, 'turf', 'jra-graded', 'https://example.com')`,
      /races_obstacle_surface_consistency/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO races (series_id, race_day_id, season, grade, obstacle, distance_m, surface, source_group, source_url)
          VALUES (${seriesId}, ${jpDayId}, 2027, 'G1', false, 3000, 'jump', 'jra-graded', 'https://example.com')`,
      /races_obstacle_surface_consistency/i,
    );
    await expectSqlRejects(
      sql`INSERT INTO venue_events (venue_id, year, on_date, kind, title_en, title_ja, title_vi, summary_en, summary_ja, summary_vi, body_en, body_ja, body_vi, featured, source_url)
          VALUES (${jpVenueId}, 1990, '2025-05-01', 'record', 'T', 'T', 'T', 'S', 'S', 'S', 'B', 'B', 'B', false, 'https://example.com')`,
      /venue_events_date_year_match/i,
    );
  });
});
