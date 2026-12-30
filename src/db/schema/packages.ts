import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { packageStatusEnum } from './enums';
import { raceDays } from './race-days';
import { venues } from './venues';

export const packages = pgTable(
  'packages',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    nameEn: text().notNull(),
    nameJa: text().notNull(),
    nameVi: text().notNull(),
    descriptionEn: text().notNull().default(''),
    descriptionJa: text().notNull().default(''),
    descriptionVi: text().notNull().default(''),
    status: packageStatusEnum().notNull().default('draft'),
    discountBps: integer().notNull().default(0),
    version: integer().notNull().default(1),
    isDemo: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('packages_id_venue_unique').on(table.id, table.venueId),
    index('packages_venue_idx').on(table.venueId),
    index('packages_status_created_idx').on(table.status, table.createdAt.desc()),
    index('packages_demo_idx').on(table.id).where(sql`${table.isDemo} = true`),
    check('packages_slug_non_empty', sql`btrim(${table.slug}) <> ''`),
    check('packages_name_en_non_empty', sql`btrim(${table.nameEn}) <> ''`),
    check('packages_name_ja_non_empty', sql`btrim(${table.nameJa}) <> ''`),
    check('packages_name_vi_non_empty', sql`btrim(${table.nameVi}) <> ''`),
    check('packages_discount_bps_range', sql`${table.discountBps} BETWEEN 0 AND 5000`),
    check('packages_version_positive', sql`${table.version} >= 1`),
  ],
);

export const packageRaceDays = pgTable(
  'package_race_days',
  {
    packageId: integer().notNull(),
    raceDayId: integer().notNull(),
    venueId: integer().notNull(),
    dayOrder: integer().notNull(),
  },
  (table) => [
    primaryKey({ name: 'package_race_days_pk', columns: [table.packageId, table.raceDayId] }),
    unique('package_race_days_order_unique').on(table.packageId, table.dayOrder),
    foreignKey({
      name: 'package_race_days_pkg_venue_fk',
      columns: [table.packageId, table.venueId],
      foreignColumns: [packages.id, packages.venueId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'package_race_days_day_venue_fk',
      columns: [table.raceDayId, table.venueId],
      foreignColumns: [raceDays.id, raceDays.venueId],
    }).onDelete('restrict'),
    index('package_race_days_day_idx').on(table.raceDayId, table.packageId),
    check('package_race_days_order_positive', sql`${table.dayOrder} >= 1`),
  ],
);
