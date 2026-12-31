import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { createTestDbWithClient } from './testing';

const DRIZZLE_DIR = path.resolve(import.meta.dirname, '../../drizzle');

async function migrateUpTo0022(client: PGlite): Promise<void> {
  const journal = JSON.parse(
    fs.readFileSync(path.join(DRIZZLE_DIR, 'meta/_journal.json'), 'utf8'),
  ) as { entries: Array<{ idx: number; tag: string }> };
  for (const entry of journal.entries) {
    if (entry.idx >= 23) continue;
    const raw = fs.readFileSync(path.join(DRIZZLE_DIR, `${entry.tag}.sql`), 'utf8');
    for (const stmt of raw.split('--> statement-breakpoint')) {
      const trimmed = stmt.trim();
      if (trimmed) await client.exec(trimmed);
    }
  }
}

describe('migration 0023: race_days.edited_by_admin_at backfill and check_ins_staff_id_idx', () => {
  it('creates partial index check_ins_staff_id_idx on fresh migrate', async () => {
    const { client } = await createTestDbWithClient();
    const res = await client.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'check_ins' AND indexname = 'check_ins_staff_id_idx'`,
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]!.indexdef).toContain('staff_id');
    expect(res.rows[0]!.indexdef).toMatch(/WHERE.*staff_id IS NOT NULL/i);
  });

  it('backfills edited_by_admin_at from real and deleted-admin race_day.schedule audit logs only', async () => {
    const client = new PGlite();
    await migrateUpTo0022(client);

    await client.exec(`
      INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
      VALUES ('tokyo', 'Tokyo', 'JP', 'Tokyo', 'Asia/Tokyo', 35.66, 139.48, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://jra.jp/tokyo');
      INSERT INTO race_days (slug, venue_id, on_date, first_race_at, time_estimated, status, date_status)
      SELECT 'day-' || n, id, ('2027-05-0' || n)::date, '2027-05-01T01:00:00Z', true, 'draft', 'confirmed'
      FROM venues CROSS JOIN generate_series(1, 5) AS n;
      INSERT INTO users (id, name, email, email_verified, role, is_demo, demo_kind, demo_expires_at)
      VALUES
        ('real-adm', 'Real Admin', 'real@example.com', true, 'admin', false, NULL, NULL),
        ('demo-adm', 'Demo Admin', 'demo@demo.invalid', true, 'admin', true, 'admin', now() + interval '1 day');
    `);

    const days = await client.query<{ id: number; slug: string }>(`SELECT id, slug FROM race_days ORDER BY id`);
    const idOf = (slug: string) => days.rows.find((d) => d.slug === slug)!.id;

    await client.exec(`
      INSERT INTO audit_logs (actor_id, action, entity, entity_id, created_at) VALUES
        ('real-adm', 'race_day.schedule', 'race_day', '${idOf('day-1')}', '2026-11-01T10:00:00Z'),
        ('real-adm', 'race_day.schedule', 'race_day', '${idOf('day-1')}', '2026-11-02T12:00:00Z'),
        ('deleted-adm', 'race_day.schedule', 'race_day', '${idOf('day-2')}', '2026-11-03T08:00:00Z'),
        ('demo-adm', 'race_day.schedule', 'race_day', '${idOf('day-3')}', '2026-11-04T08:00:00Z'),
        ('real-adm', 'race_day.gate_open', 'race_day', '${idOf('day-4')}', '2026-11-05T08:00:00Z');
    `);

    const sql0023 = fs.readFileSync(
      path.join(DRIZZLE_DIR, '0023_race_days_admin_edit_and_checkin_staff_idx.sql'),
      'utf8',
    );
    for (const stmt of sql0023.split('--> statement-breakpoint')) {
      const trimmed = stmt.trim();
      if (trimmed) await client.exec(trimmed);
    }

    const after = await client.query<{ slug: string; edited_by_admin_at: string | null }>(
      `SELECT slug, edited_by_admin_at FROM race_days ORDER BY slug`,
    );
    const bySlug = new Map(after.rows.map((r) => [r.slug, r.edited_by_admin_at ? new Date(r.edited_by_admin_at).toISOString() : null]));
    expect(bySlug.get('day-1')).toBe('2026-11-02T12:00:00.000Z');
    expect(bySlug.get('day-2')).toBe('2026-11-03T08:00:00.000Z');
    expect(bySlug.get('day-3')).toBeNull();
    expect(bySlug.get('day-4')).toBeNull();
    expect(bySlug.get('day-5')).toBeNull();
  });
});
