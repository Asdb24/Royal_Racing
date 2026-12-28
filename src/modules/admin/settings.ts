import { inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { settings } from '@/db/schema';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from './actor';
import { recordAudit } from './audit';
import type {
  AdminSettingsSnapshot,
  AdminSettingsValues,
  SettingsFieldErrorCode,
  SettingsFieldKey,
  UpdateSettingsError,
} from './types';

const SETTINGS_LOCK_KEY = 7281901;

const KEY_MAP: Record<SettingsFieldKey, string> = {
  holdMinutes: 'hold_minutes',
  holdExtensions: 'hold_extensions',
  ticketsPerDay: 'tickets_per_day',
  salesCloseMinutes: 'sales_close_minutes',
  refundFullHours: 'refund_full_hours',
  refundPartialHours: 'refund_partial_hours',
  refundPartialBps: 'refund_partial_bps',
};

const FIELD_KEYS = Object.keys(KEY_MAP) as SettingsFieldKey[];
const DB_KEYS = Object.values(KEY_MAP);

export const DEFAULT_SETTINGS: AdminSettingsValues = {
  holdMinutes: 10,
  holdExtensions: 2,
  ticketsPerDay: 6,
  salesCloseMinutes: 60,
  refundFullHours: 168,
  refundPartialHours: 48,
  refundPartialBps: 5000,
};

const BOUNDS: Record<SettingsFieldKey, { min: number; max: number }> = {
  holdMinutes: { min: 1, max: 120 },
  holdExtensions: { min: 0, max: 10 },
  ticketsPerDay: { min: 1, max: 20 },
  salesCloseMinutes: { min: 0, max: 1440 },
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
  return {
    version,
    values: {
      holdMinutes: readInt(map.get(KEY_MAP.holdMinutes), DEFAULT_SETTINGS.holdMinutes),
      holdExtensions: readInt(map.get(KEY_MAP.holdExtensions), DEFAULT_SETTINGS.holdExtensions),
      ticketsPerDay: readInt(map.get(KEY_MAP.ticketsPerDay), DEFAULT_SETTINGS.ticketsPerDay),
      salesCloseMinutes: readInt(map.get(KEY_MAP.salesCloseMinutes), DEFAULT_SETTINGS.salesCloseMinutes),
      refundFullHours: readInt(map.get(KEY_MAP.refundFullHours), DEFAULT_SETTINGS.refundFullHours),
      refundPartialHours: readInt(map.get(KEY_MAP.refundPartialHours), DEFAULT_SETTINGS.refundPartialHours),
      refundPartialBps: readInt(map.get(KEY_MAP.refundPartialBps), DEFAULT_SETTINGS.refundPartialBps),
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
  for (const key of FIELD_KEYS) {
    const dbKey = KEY_MAP[key];
    const jsonVal = JSON.stringify(input.values[key]);
    await tdb.execute(sql`
      INSERT INTO settings (key, value, version, updated_at)
      VALUES (${dbKey}, ${jsonVal}::jsonb, ${nextVersion}, clock_timestamp())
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
