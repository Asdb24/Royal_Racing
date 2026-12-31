import { inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { settings } from '@/db/schema';
import { DEFAULT_REFUND_POLICY_VALUES } from '@/lib/baseline-defaults';
import {
  BOOKING_LIMIT_BOUNDS,
  DEFAULT_BOOKING_LIMITS,
  DEFAULT_PHASE7_LIMITS,
  PHASE7_LIMIT_BOUNDS,
  PHASE7_SETTING_KEYS,
} from '@/modules/booking';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from './audit';
import type {
  AdminSettingsSnapshot,
  AdminSettingsValues,
  RefundPolicy,
  SettingsFieldErrorCode,
  SettingsFieldKey,
  UpdateSettingsError,
} from './types';

const SETTINGS_LOCK_KEY = 7281901;

const DB_KEYS = [
  'hold_minutes',
  'hold_extensions',
  'tickets_per_day',
  'sales_close_minutes',
  'transfer_expiry_hours',
  PHASE7_SETTING_KEYS.waitlistOfferMinutes,
  PHASE7_SETTING_KEYS.ballotClaimHours,
  PHASE7_SETTING_KEYS.maxAlertsPerUser,
  'refund_policy',
] as const;

type SettingRow = { key: (typeof DB_KEYS)[number]; value: number | RefundPolicy };

function toSettingRows(values: AdminSettingsValues): SettingRow[] {
  return [
    { key: 'hold_minutes', value: values.holdMinutes },
    { key: 'hold_extensions', value: values.holdExtensions },
    { key: 'tickets_per_day', value: values.ticketsPerDay },
    { key: 'sales_close_minutes', value: values.salesCloseMinutes },
    { key: 'transfer_expiry_hours', value: values.transferExpiryHours },
    { key: PHASE7_SETTING_KEYS.waitlistOfferMinutes, value: values.waitlistOfferMinutes },
    { key: PHASE7_SETTING_KEYS.ballotClaimHours, value: values.ballotClaimHours },
    { key: PHASE7_SETTING_KEYS.maxAlertsPerUser, value: values.maxAlertsPerUser },
    { key: 'refund_policy', value: toRefundPolicy(values) },
  ];
}

export function toRefundPolicy(values: AdminSettingsValues): RefundPolicy {
  return {
    fullBeforeHours: values.refundFullHours,
    partialBeforeHours: values.refundPartialHours,
    partialBps: values.refundPartialBps,
  };
}

export const DEFAULT_SETTINGS: AdminSettingsValues = {
  holdMinutes: DEFAULT_BOOKING_LIMITS.holdMinutes,
  holdExtensions: DEFAULT_BOOKING_LIMITS.holdExtensions,
  ticketsPerDay: DEFAULT_BOOKING_LIMITS.ticketsPerDay,
  salesCloseMinutes: DEFAULT_BOOKING_LIMITS.salesCloseMinutes,
  transferExpiryHours: DEFAULT_PHASE7_LIMITS.transferExpiryHours,
  waitlistOfferMinutes: DEFAULT_PHASE7_LIMITS.waitlistOfferMinutes,
  ballotClaimHours: DEFAULT_PHASE7_LIMITS.ballotClaimHours,
  maxAlertsPerUser: DEFAULT_PHASE7_LIMITS.maxAlertsPerUser,
  refundFullHours: DEFAULT_REFUND_POLICY_VALUES.fullBeforeHours,
  refundPartialHours: DEFAULT_REFUND_POLICY_VALUES.partialBeforeHours,
  refundPartialBps: DEFAULT_REFUND_POLICY_VALUES.partialBps,
};

const FIELD_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingsFieldKey[];

const BOUNDS: Record<SettingsFieldKey, { min: number; max: number }> = {
  holdMinutes: BOOKING_LIMIT_BOUNDS.holdMinutes,
  holdExtensions: BOOKING_LIMIT_BOUNDS.holdExtensions,
  ticketsPerDay: BOOKING_LIMIT_BOUNDS.ticketsPerDay,
  salesCloseMinutes: BOOKING_LIMIT_BOUNDS.salesCloseMinutes,
  transferExpiryHours: PHASE7_LIMIT_BOUNDS.transferExpiryHours,
  waitlistOfferMinutes: PHASE7_LIMIT_BOUNDS.waitlistOfferMinutes,
  ballotClaimHours: PHASE7_LIMIT_BOUNDS.ballotClaimHours,
  maxAlertsPerUser: PHASE7_LIMIT_BOUNDS.maxAlertsPerUser,
  refundFullHours: { min: 1, max: 8760 },
  refundPartialHours: { min: 0, max: 8760 },
  refundPartialBps: { min: 0, max: 10000 },
};

class SettingsRollbackError extends Error {
  readonly payload: UpdateSettingsError;
  constructor(payload: UpdateSettingsError) {
    super('Settings rollback');
    this.payload = payload;
  }
}

export function validateSettingsValues(
  values: AdminSettingsValues,
): Partial<Record<SettingsFieldKey, SettingsFieldErrorCode>> {
  const fields: Partial<Record<SettingsFieldKey, SettingsFieldErrorCode>> = {};
  for (const key of FIELD_KEYS) {
    const val = values[key];
    const bound = BOUNDS[key];
    if (typeof val !== 'number' || !Number.isInteger(val)) {
      fields[key] = 'INVALID_INTEGER';
    } else if (val < bound.min || val > bound.max) {
      fields[key] = 'OUT_OF_RANGE';
    }
  }
  if (
    !fields.refundFullHours &&
    !fields.refundPartialHours &&
    values.refundPartialHours > values.refundFullHours
  ) {
    fields.refundPartialHours = 'PARTIAL_AFTER_FULL';
  }
  return fields;
}

function readInt(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) ? raw : fallback;
}

function rowsToSnapshot(
  rows: ReadonlyArray<{ key: string; value: unknown; version: number }>,
): AdminSettingsSnapshot {
  const map = new Map<string, unknown>();
  let version = 1;
  for (const row of rows) {
    map.set(row.key, row.value);
    if (row.version > version) version = row.version;
  }
  const policy = (map.get('refund_policy') ?? {}) as Partial<Record<keyof RefundPolicy, unknown>>;
  return {
    version,
    values: {
      holdMinutes: readInt(map.get('hold_minutes'), DEFAULT_SETTINGS.holdMinutes),
      holdExtensions: readInt(map.get('hold_extensions'), DEFAULT_SETTINGS.holdExtensions),
      ticketsPerDay: readInt(map.get('tickets_per_day'), DEFAULT_SETTINGS.ticketsPerDay),
      salesCloseMinutes: readInt(map.get('sales_close_minutes'), DEFAULT_SETTINGS.salesCloseMinutes),
      transferExpiryHours: readInt(map.get('transfer_expiry_hours'), DEFAULT_SETTINGS.transferExpiryHours),
      waitlistOfferMinutes: readInt(map.get(PHASE7_SETTING_KEYS.waitlistOfferMinutes), DEFAULT_SETTINGS.waitlistOfferMinutes),
      ballotClaimHours: readInt(map.get(PHASE7_SETTING_KEYS.ballotClaimHours), DEFAULT_SETTINGS.ballotClaimHours),
      maxAlertsPerUser: readInt(map.get(PHASE7_SETTING_KEYS.maxAlertsPerUser), DEFAULT_SETTINGS.maxAlertsPerUser),
      refundFullHours: readInt(policy.fullBeforeHours, DEFAULT_SETTINGS.refundFullHours),
      refundPartialHours: readInt(policy.partialBeforeHours, DEFAULT_SETTINGS.refundPartialHours),
      refundPartialBps: readInt(policy.partialBps, DEFAULT_SETTINGS.refundPartialBps),
    },
  };
}

export async function readSettingsSnapshot(db: Db): Promise<AdminSettingsSnapshot> {
  const rows = await db
    .select({ key: settings.key, value: settings.value, version: settings.version })
    .from(settings)
    .where(inArray(settings.key, DB_KEYS));
  return rowsToSnapshot(rows);
}

export async function getSettings(
  db: Db,
  actor: Viewer | null,
): Promise<Result<AdminSettingsSnapshot, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  return { ok: true, value: await readSettingsSnapshot(db) };
}

function diffSettings(
  before: AdminSettingsValues,
  after: AdminSettingsValues,
): { before: Record<string, number>; after: Record<string, number> } {
  const diffBefore: Record<string, number> = {};
  const diffAfter: Record<string, number> = {};
  for (const key of FIELD_KEYS) {
    if (before[key] !== after[key]) {
      diffBefore[key] = before[key];
      diffAfter[key] = after[key];
    }
  }
  return { before: diffBefore, after: diffAfter };
}

async function runUpdateSettingsTx(
  tdb: Db,
  actor: Viewer | null,
  input: { expectedVersion: number; values: AdminSettingsValues },
): Promise<AdminSettingsSnapshot> {
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new SettingsRollbackError(auth.error);
  if (checkDemoAdminAction(auth.value, 'saveSettingsAction') !== 'ALLOW') {
    throw new SettingsRollbackError('DEMO_READ_ONLY');
  }

  const fields = validateSettingsValues(input.values);
  if (Object.keys(fields).length > 0) {
    throw new SettingsRollbackError({ code: 'INVALID', fields });
  }

  await tdb.execute(sql`SELECT pg_advisory_xact_lock(${SETTINGS_LOCK_KEY})`);
  const keyList = sql.join(DB_KEYS.map((k) => sql`${k}::text`), sql`, `);
  const lockedRows = await queryRows<{ key: string; value: unknown; version: number }>(
    tdb,
    sql`
      SELECT key, value, version
      FROM settings
      WHERE key IN (${keyList})
      FOR UPDATE
    `,
  );
  const current = rowsToSnapshot(lockedRows.map((r) => ({ ...r, version: Number(r.version) })));
  if (current.version !== input.expectedVersion) {
    throw new SettingsRollbackError({ code: 'STALE' });
  }

  const nextVersion = current.version + 1;
  for (const { key, value } of toSettingRows(input.values)) {
    await tdb.execute(sql`
      INSERT INTO settings (key, value, version, updated_at)
      VALUES (${key}, ${JSON.stringify(value)}::jsonb, ${nextVersion}, clock_timestamp())
      ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value,
          version = EXCLUDED.version,
          updated_at = clock_timestamp()
    `);
  }

  const diff = diffSettings(current.values, input.values);
  if (Object.keys(diff.after).length > 0) {
    await recordAudit(tdb, {
      actorId: auth.value.id,
      action: 'settings.update',
      entity: 'settings',
      entityId: 'global',
      before: diff.before,
      after: diff.after,
    });
  }

  return { version: nextVersion, values: { ...input.values } };
}

export async function updateSettings(
  db: Db,
  actor: Viewer | null,
  input: { expectedVersion: number; values: AdminSettingsValues },
): Promise<Result<AdminSettingsSnapshot, UpdateSettingsError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (checkDemoAdminAction(preAuth.value, 'saveSettingsAction') !== 'ALLOW') {
    return { ok: false, error: 'DEMO_READ_ONLY' };
  }

  try {
    const snapshot = await db.transaction((tx) =>
      runUpdateSettingsTx(tx as unknown as Db, actor, input),
    );
    return { ok: true, value: snapshot };
  } catch (err) {
    if (err instanceof SettingsRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}
