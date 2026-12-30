import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { orders } from './booking';
import { lotteryEntryStatusEnum, lotteryStatusEnum } from './enums';
import { users } from './identity';
import { raceDays } from './race-days';
import { stands } from './venues';

const REVEAL_CONSISTENCY_SQL = (
  status: unknown,
  seedRevealed: unknown,
  entriesDigest: unknown,
  standCapacities: unknown,
  drawnAt: unknown,
) => sql`(
  (
    ${status} IN ('claim_window', 'completed')
    AND ${seedRevealed} IS NOT NULL AND ${seedRevealed} ~ '^[a-f0-9]{64}$'
    AND ${entriesDigest} IS NOT NULL AND ${entriesDigest} ~ '^[a-f0-9]{64}$'
    AND ${standCapacities} IS NOT NULL AND jsonb_typeof(${standCapacities}) = 'object'
    AND ${drawnAt} IS NOT NULL
  ) OR (
    ${status} IN ('scheduled', 'open')
    AND ${seedRevealed} IS NULL
    AND ${entriesDigest} IS NULL
    AND ${standCapacities} IS NULL
    AND ${drawnAt} IS NULL
  ) OR (
    ${status} = 'cancelled'
    AND (
      (${seedRevealed} IS NULL AND ${entriesDigest} IS NULL AND ${standCapacities} IS NULL AND ${drawnAt} IS NULL)
      OR (
        ${seedRevealed} IS NOT NULL AND ${seedRevealed} ~ '^[a-f0-9]{64}$'
        AND ${entriesDigest} IS NOT NULL AND ${entriesDigest} ~ '^[a-f0-9]{64}$'
        AND ${standCapacities} IS NOT NULL AND jsonb_typeof(${standCapacities}) = 'object'
        AND ${drawnAt} IS NOT NULL
      )
    )
  )
)`;

export const lotteries = pgTable(
  'lotteries',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    raceDayId: integer()
      .notNull()
      .unique()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    status: lotteryStatusEnum().notNull().default('scheduled'),
    registrationOpensAt: timestamp({ withTimezone: true }).notNull(),
    registrationClosesAt: timestamp({ withTimezone: true }).notNull(),
    claimWindowHours: integer().notNull().default(48),
    claimEndsAt: timestamp({ withTimezone: true }),
    seedCommitment: text().notNull(),
    seedSecretCiphertext: text().notNull(),
    seedRevealed: text(),
    entriesDigest: text(),
    standCapacities: jsonb().$type<Record<string, number> | null>(),
    drawnAt: timestamp({ withTimezone: true }),
    drawnByActorId: text(),
    isDemo: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('lotteries_id_race_day_unique').on(table.id, table.raceDayId),
    index('lotteries_status_opens_idx').on(table.status, table.registrationOpensAt).where(sql`${table.status} = 'scheduled'`),
    index('lotteries_status_closes_idx').on(table.status, table.registrationClosesAt).where(sql`${table.status} IN ('scheduled', 'open')`),
    index('lotteries_status_claim_ends_idx').on(table.status, table.claimEndsAt).where(sql`${table.status} = 'claim_window'`),
    index('lotteries_is_demo_idx').on(table.isDemo).where(sql`${table.isDemo} = true`),
    check('lotteries_registration_window_valid', sql`${table.registrationClosesAt} > ${table.registrationOpensAt}`),
    check('lotteries_claim_window_hours_range', sql`${table.claimWindowHours} BETWEEN 1 AND 168`),
    check('lotteries_seed_commitment_hex', sql`${table.seedCommitment} ~ '^[a-f0-9]{64}$'`),
    check('lotteries_seed_ciphertext_format', sql`${table.seedSecretCiphertext} ~ '^(v1:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]{128}|v2:[a-z0-9_-]{1,16}:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]{128})$'`),
    check('lotteries_drawn_by_non_empty', sql`${table.drawnByActorId} IS NULL OR btrim(${table.drawnByActorId}) <> ''`),
    check('lotteries_claim_ends_at_required', sql`${table.status} <> 'claim_window' OR ${table.claimEndsAt} IS NOT NULL`),
    check('lotteries_stand_capacities_non_negative', sql`public.is_valid_stand_capacities(${table.standCapacities})`),
    check('lotteries_reveal_consistency', REVEAL_CONSISTENCY_SQL(table.status, table.seedRevealed, table.entriesDigest, table.standCapacities, table.drawnAt)),
  ],
);

export const lotteryEntries = pgTable(
  'lottery_entries',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    lotteryId: integer()
      .notNull()
      .references(() => lotteries.id, { onDelete: 'restrict' }),
    raceDayId: integer().notNull(),
    standId: integer().notNull(),
    venueId: integer().notNull(),
    userId: text().references(() => users.id, { onDelete: 'set null' }),
    quantity: integer().notNull(),
    status: lotteryEntryStatusEnum().notNull().default('submitted'),
    drawRank: text(),
    claimExpiresAt: timestamp({ withTimezone: true }),
    orderId: integer().references(() => orders.id, { onDelete: 'set null' }),
    isDemo: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`date_trunc('milliseconds', clock_timestamp())`),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'lottery_entries_race_day_venue_fk',
      columns: [table.raceDayId, table.venueId],
      foreignColumns: [raceDays.id, raceDays.venueId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'lottery_entries_stand_venue_fk',
      columns: [table.standId, table.venueId],
      foreignColumns: [stands.id, stands.venueId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'lottery_entries_lottery_race_day_fk',
      columns: [table.lotteryId, table.raceDayId],
      foreignColumns: [lotteries.id, lotteries.raceDayId],
    }).onDelete('restrict'),
    uniqueIndex('lottery_entries_one_per_user_unique')
      .on(table.lotteryId, table.userId)
      .where(sql`${table.status} NOT IN ('withdrawn', 'cancelled') AND ${table.userId} IS NOT NULL`),
    index('lottery_entries_lottery_stand_status_idx').on(table.lotteryId, table.standId, table.status),
    index('lottery_entries_lottery_rank_idx')
      .on(table.lotteryId, table.drawRank, table.id)
      .where(sql`${table.drawRank} IS NOT NULL`),
    index('lottery_entries_user_created_idx')
      .on(table.userId, table.createdAt)
      .where(sql`${table.userId} IS NOT NULL`),
    index('lottery_entries_is_demo_idx').on(table.isDemo).where(sql`${table.isDemo} = true`),
    check('lottery_entries_quantity_range', sql`${table.quantity} BETWEEN 1 AND 20`),
    check('lottery_entries_draw_rank_hex', sql`${table.drawRank} IS NULL OR ${table.drawRank} ~ '^[a-f0-9]{64}$'`),
    check('lottery_entries_pre_draw_fields', sql`${table.status} NOT IN ('submitted', 'withdrawn') OR (${table.drawRank} IS NULL AND ${table.claimExpiresAt} IS NULL AND ${table.orderId} IS NULL)`),
    check('lottery_entries_post_draw_rank_required', sql`${table.status} NOT IN ('won', 'lost', 'claimed', 'expired') OR ${table.drawRank} IS NOT NULL`),
    check('lottery_entries_winner_expiry_required', sql`${table.status} NOT IN ('won', 'claimed', 'expired') OR ${table.claimExpiresAt} IS NOT NULL`),
    check('lottery_entries_lost_no_expiry', sql`${table.status} <> 'lost' OR (${table.claimExpiresAt} IS NULL AND ${table.orderId} IS NULL)`),
    check('lottery_entries_claimed_requires_order', sql`${table.status} <> 'claimed' OR ${table.orderId} IS NOT NULL`),
  ],
);
