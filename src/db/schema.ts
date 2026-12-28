import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const countryEnum = pgEnum('country', ['US', 'JP']);
export const venueSurfaceEnum = pgEnum('venue_surface', ['dirt', 'turf', 'synthetic']);
export const directionEnum = pgEnum('direction', ['left', 'right', 'straight']);
export const disciplineEnum = pgEnum('discipline', ['gallop', 'harness', 'banei']);
export const organiserEnum = pgEnum('organiser', ['JRA', 'NAR', 'US']);
export const venueStatusEnum = pgEnum('venue_status', ['active', 'seasonal', 'suspended', 'closed']);
export const eventKindEnum = pgEnum('event_kind', [
  'founding',
  'record',
  'victory',
  'shock',
  'building',
]);
export const raceDayStatusEnum = pgEnum('race_day_status', [
  'draft',
  'on_sale',
  'closed',
  'finished',
  'cancelled',
]);
export const dateStatusEnum = pgEnum('date_status', ['confirmed', 'tentative']);
export const gradeEnum = pgEnum('grade', ['G1', 'G2', 'G3', 'L']);
export const pendingGradeEnum = pgEnum('pending_grade', ['G1', 'G2', 'G3']);
export const raceSurfaceEnum = pgEnum('race_surface', ['dirt', 'turf', 'synthetic', 'jump']);
export const sourceGroupEnum = pgEnum('source_group', [
  'jra-graded',
  'jra-listed',
  'nar-dirt',
  'us-graded',
  'us-listed',
]);
export const standCodeEnum = pgEnum('stand_code', ['bend', 'main', 'finish', 'standing']);
export const standKindEnum = pgEnum('stand_kind', ['reserved', 'general']);
export const currencyEnum = pgEnum('currency', ['USD', 'JPY']);
export const horseSexEnum = pgEnum('horse_sex', ['horse', 'mare', 'gelding']);
export const silkPatternEnum = pgEnum('silk_pattern', ['chevron', 'hoop', 'diamond', 'spot']);

export const venues = pgTable(
  'venues',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    nameEn: text().notNull(),
    nameJa: text(),
    country: countryEnum().notNull(),
    region: text().notNull(),
    timezone: text().notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    surface: venueSurfaceEnum('surface').array().notNull(),
    direction: directionEnum().notNull(),
    discipline: disciplineEnum().notNull(),
    organiser: organiserEnum().notNull(),
    status: venueStatusEnum().notNull(),
    circumferenceM: integer(),
    sourceUrl: text().notNull(),
  },
  (table) => [
    index('venues_country_idx').on(table.country),
    check('venues_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
    check('venues_surface_non_empty', sql`cardinality(${table.surface}) > 0`),
    check(
      'venues_circumference_positive',
      sql`${table.circumferenceM} IS NULL OR ${table.circumferenceM} > 0`,
    ),
  ],
);

export const horses = pgTable(
  'horses',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    nameJa: text(),
    country: countryEnum().notNull(),
    foaledYear: integer().notNull(),
    sex: horseSexEnum().notNull(),
    starts: integer().notNull(),
    wins: integer().notNull(),
    recordAsOf: date(),
    active: boolean().notNull(),
    legend: boolean().notNull(),
    silkPattern: silkPatternEnum().notNull(),
    silkColorA: text().notNull(),
    silkColorB: text().notNull(),
    sourceUrl: text().notNull(),
  },
  (table) => [
    check('horses_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
    check(
      'horses_record_valid',
      sql`${table.starts} >= 0 AND ${table.wins} >= 0 AND ${table.wins} <= ${table.starts}`,
    ),
    check(
      'horses_record_as_of_active',
      sql`NOT ${table.active} OR ${table.recordAsOf} IS NOT NULL`,
    ),
  ],
);

export const venueEvents = pgTable(
  'venue_events',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    year: integer().notNull(),
    onDate: date(),
    kind: eventKindEnum().notNull(),
    titleEn: text().notNull(),
    titleJa: text().notNull(),
    titleVi: text().notNull(),
    summaryEn: text().notNull(),
    summaryJa: text().notNull(),
    summaryVi: text().notNull(),
    bodyEn: text().notNull(),
    bodyJa: text().notNull(),
    bodyVi: text().notNull(),
    featured: boolean().notNull().default(false),
    sourceUrl: text().notNull(),
  },
  (table) => [
    uniqueIndex('venue_events_venue_year_title_unique').on(
      table.venueId,
      table.year,
      table.titleEn,
    ),
    index('venue_events_venue_year_idx').on(table.venueId, table.year),
    check('venue_events_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
  ],
);

export const venueEventHorses = pgTable(
  'venue_event_horses',
  {
    eventId: integer()
      .notNull()
      .references(() => venueEvents.id, { onDelete: 'cascade' }),
    horseId: integer()
      .notNull()
      .references(() => horses.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.horseId] }),
    index('venue_event_horses_horse_idx').on(table.horseId),
  ],
);

export const raceSeries = pgTable('race_series', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  slug: text().notNull().unique(),
  nameEn: text().notNull(),
  nameJa: text(),
});

export const raceDays = pgTable(
  'race_days',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    onDate: date().notNull(),
    firstRaceAt: timestamp({ withTimezone: true }).notNull(),
    timeEstimated: boolean().notNull().default(true),
    status: raceDayStatusEnum().notNull().default('on_sale'),
    dateStatus: dateStatusEnum().notNull(),
  },
  (table) => [
    uniqueIndex('race_days_venue_date_unique').on(table.venueId, table.onDate),
    index('race_days_on_date_idx').on(table.onDate),
    index('race_days_venue_idx').on(table.venueId),
  ],
);

export const races = pgTable(
  'races',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    seriesId: integer()
      .notNull()
      .references(() => raceSeries.id, { onDelete: 'cascade' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'cascade' }),
    season: integer().notNull(),
    startsAt: timestamp({ withTimezone: true }),
    dateStatus: dateStatusEnum().notNull().default('confirmed'),
    grade: gradeEnum().notNull(),
    obstacle: boolean().notNull().default(false),
    distanceM: integer().notNull(),
    surface: raceSurfaceEnum().notNull(),
    pendingGrade: pendingGradeEnum(),
    sourceGroup: sourceGroupEnum().notNull(),
    sourceUrl: text().notNull(),
  },
  (table) => [
    uniqueIndex('races_series_season_unique').on(table.seriesId, table.season),
    index('races_race_day_idx').on(table.raceDayId),
    index('races_season_source_group_idx').on(table.season, table.sourceGroup),
    index('races_season_grade_idx').on(table.season, table.grade),
    index('races_surface_idx').on(table.surface),
    check('races_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
    check('races_distance_positive', sql`${table.distanceM} > 0`),
  ],
);

export const stands = pgTable(
  'stands',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    code: standCodeEnum().notNull(),
    kind: standKindEnum().notNull(),
    capacity: integer().notNull(),
    covered: boolean().notNull().default(false),
    trackView: text().notNull(),
  },
  (table) => [
    uniqueIndex('stands_venue_code_unique').on(table.venueId, table.code),
    check('stands_capacity_positive', sql`${table.capacity} > 0`),
  ],
);

export const raceDayStands = pgTable(
  'race_day_stands',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'cascade' }),
    standId: integer()
      .notNull()
      .references(() => stands.id, { onDelete: 'cascade' }),
    priceMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
  },
  (table) => [
    uniqueIndex('race_day_stands_day_stand_unique').on(table.raceDayId, table.standId),
    index('race_day_stands_day_idx').on(table.raceDayId),
    check('race_day_stands_price_positive', sql`${table.priceMinor} > 0`),
  ],
);

export const horseTitles = pgTable(
  'horse_titles',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    horseId: integer()
      .notNull()
      .references(() => horses.id, { onDelete: 'cascade' }),
    titleEn: text().notNull(),
    titleJa: text().notNull(),
    titleVi: text().notNull(),
    year: integer().notNull(),
  },
  (table) => [
    uniqueIndex('horse_titles_horse_title_year_unique').on(
      table.horseId,
      table.titleEn,
      table.year,
    ),
    index('horse_titles_horse_idx').on(table.horseId),
  ],
);

export const jockeys = pgTable(
  'jockeys',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    nameJa: text(),
    country: countryEnum().notNull(),
    noteEn: text().notNull(),
    noteJa: text().notNull(),
    noteVi: text().notNull(),
    sourceUrl: text().notNull(),
  },
  (table) => [check('jockeys_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`)],
);

export const horseJockeys = pgTable(
  'horse_jockeys',
  {
    horseId: integer()
      .notNull()
      .references(() => horses.id, { onDelete: 'cascade' }),
    jockeyId: integer()
      .notNull()
      .references(() => jockeys.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.horseId, table.jockeyId] }),
    index('horse_jockeys_jockey_idx').on(table.jockeyId),
  ],
);

export const imports = pgTable('imports', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  file: text().notNull(),
  added: integer().notNull(),
  changed: integer().notNull(),
  missing: integer().notNull(),
  ok: boolean().notNull(),
});
