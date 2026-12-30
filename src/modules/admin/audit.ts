import { isPgId } from '@/db/int4';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { auditLogs, raceDays, users, venues } from '@/db/schema';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '@/modules/access';
import type { AuditListResult, AuditLogInput, AuditLogItem, Currency } from './types';

const AUDIT_PAGE_SIZE = 25;
const POS_INT_RE = /^\d+$/;

function parsePositiveIntId(raw: string): number | null {
  if (!POS_INT_RE.test(raw)) return null;
  const id = Number(raw);
  return isPgId(id) ? id : null;
}

async function loadRaceDayCurrencies(
  db: Db,
  rows: ReadonlyArray<{ entity: string; entityId: string }>,
): Promise<Map<number, Currency>> {
  const ids = new Set<number>();
  for (const row of rows) {
    if (row.entity !== 'race_day') continue;
    const id = parsePositiveIntId(row.entityId);
    if (id !== null) ids.add(id);
  }
  if (ids.size === 0) return new Map();
  const found = await db
    .select({ id: raceDays.id, currency: venues.currency })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(inArray(raceDays.id, [...ids]));
  return new Map(found.map((r) => [r.id, r.currency as Currency]));
}

const SENSITIVE_KEY_RE =
  /password|token|secret|email|apikey|authorization|cookie|privatekey/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[_-]/g, '');
  return SENSITIVE_KEY_RE.test(normalized);
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    return value.map((item) => sanitizeValue(item, seen));
  }
  if (isPlainRecord(value)) {
    return sanitizeRecordInternal(value, seen);
  }
  return value;
}

function sanitizeRecordInternal(
  input: Record<string, unknown>,
  seen: WeakSet<object>,
): Record<string, unknown> {
  if (seen.has(input)) return { circular: true };
  seen.add(input);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (isSensitiveKey(key)) continue;
    out[key] = sanitizeValue(value, seen);
  }
  return out;
}

export function sanitizeAuditObject(
  input: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!input) return null;
  return sanitizeRecordInternal(input, new WeakSet<object>());
}

export async function recordAudit(tx: Db, input: AuditLogInput): Promise<void> {
  await tx.insert(auditLogs).values({
    actorId: input.actorId,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId,
    before: sanitizeAuditObject(input.before),
    after: sanitizeAuditObject(input.after),
  });
}

export async function countAuditRows(
  db: Db,
  opts: { entity?: string; demoOnly?: boolean } = {},
): Promise<number> {
  if (opts.demoOnly === true) {
    const whereClause = opts.entity
      ? and(eq(auditLogs.entity, opts.entity), eq(users.isDemo, true))
      : eq(users.isDemo, true);
    const [row] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(auditLogs)
      .innerJoin(users, eq(auditLogs.actorId, users.id))
      .where(whereClause);
    return Number(row?.total ?? 0);
  }
  const whereClause = opts.entity ? eq(auditLogs.entity, opts.entity) : undefined;
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(whereClause);
  return Number(row?.total ?? 0);
}

export async function queryAuditRows(
  db: Db,
  opts: { entity?: string; limit: number; offset: number; demoOnly?: boolean },
): Promise<AuditLogItem[]> {
  const selectFields = {
    id: auditLogs.id,
    actorId: auditLogs.actorId,
    actorName: users.name,
    action: auditLogs.action,
    entity: auditLogs.entity,
    entityId: auditLogs.entityId,
    before: auditLogs.before,
    after: auditLogs.after,
    createdAt: auditLogs.createdAt,
  };
  const rows = opts.demoOnly === true
    ? await db
      .select(selectFields)
      .from(auditLogs)
      .innerJoin(users, eq(auditLogs.actorId, users.id))
      .where(opts.entity ? and(eq(auditLogs.entity, opts.entity), eq(users.isDemo, true)) : eq(users.isDemo, true))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(opts.limit)
      .offset(opts.offset)
    : await db
      .select(selectFields)
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(opts.entity ? eq(auditLogs.entity, opts.entity) : undefined)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(opts.limit)
      .offset(opts.offset);

  const currencyByDayId = await loadRaceDayCurrencies(db, rows);
  return rows.map((row) => {
    const dayId = row.entity === 'race_day' ? parsePositiveIntId(row.entityId) : null;
    const currency = dayId !== null ? currencyByDayId.get(dayId) : undefined;
    return {
      ...row,
      actorName: row.actorName ?? null,
      before: row.before ?? null,
      after: row.after ?? null,
      ...(currency ? { currency } : {}),
    };
  });
}

export async function listAudit(
  db: Db,
  actor: Viewer | null,
  filter: { entity?: string; page?: number } = {},
): Promise<Result<AuditListResult, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  const entity = filter.entity?.trim() || undefined;
  const demoOnly = auth.value.isDemo === true;
  const total = await countAuditRows(db, { entity, demoOnly });
  if (total === 0) {
    return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  }

  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const rawPage = filter.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await queryAuditRows(db, {
    entity,
    demoOnly,
    limit: AUDIT_PAGE_SIZE,
    offset: (page - 1) * AUDIT_PAGE_SIZE,
  });

  return { ok: true, value: { items, total, page, pages } };
}
