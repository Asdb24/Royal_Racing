import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import {
  horses,
  importPreviews,
  imports,
  jockeys,
  users,
  venueEvents,
  venues,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';

const state: { db: Db | null; viewer: Viewer | null } = { db: null, viewer: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: vi.fn() }));
vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return {
    ...actual,
    db: () => {
      if (!state.db) throw new Error('Test db not initialized');
      return state.db;
    },
  };
});
vi.mock('@/modules/identity', async () => {
  const actual = await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity');
  return { ...actual, getViewer: async () => state.viewer };
});

import { GET as getTemplate } from '@/app/api/admin/import/template/route';
import {
  createHorseAction,
  createJockeyAction,
  updateHorseAction,
  updateJockeyAction,
} from './content-catalog-actions';
import {
  createVenueAction,
  createVenueEventAction,
  updateVenueAction,
  updateVenueEventAction,
} from './content-venue-actions';
import { INITIAL_IMPORT_ACTION_STATE } from './import-action-state';
import {
  commitImportAction,
  previewImportAction,
} from './import-actions';
import { INITIAL_ADMIN_ACTION_STATE } from './types';

let pgDb: PgTestDb;
let db: Db;
let venueId = 0;
let eventId = 0;
let horseId = 0;
let jockeyId = 0;

function makeForm(entries: Record<string, string | File>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

async function snapshotCounts() {
  const [v, ve, h, j, im, ip] = await Promise.all([
    db.select().from(venues),
    db.select().from(venueEvents),
    db.select().from(horses),
    db.select().from(jockeys),
    db.select().from(imports),
    db.select().from(importPreviews),
  ]);
  return {
    venues: v.map((r) => `${r.slug}:${r.version}:${r.nameEn}`),
    events: ve.map((r) => `${r.id}:${r.version}:${r.titleEn}`),
    horses: h.map((r) => `${r.slug}:${r.version}:${r.name}`),
    jockeys: j.map((r) => `${r.slug}:${r.version}:${r.name}`),
    imports: im.length,
    previews: ip.length,
  };
}

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://royal:royal@127.0.0.1:5434/rr_test_contentpg';
  process.env.SITE_URL = 'http://127.0.0.1:3200';
  process.env.AUTH_SECRET = 'content-atk-auth-secret-at-least-32-chars-0001';
  process.env.TICKET_SECRET = 'content-atk-ticket-secret-at-least-32-chars-002';
  process.env.PAYMENT_SIMULATOR_SECRET = 'content-atk-sim-secret-at-least-32-chars-0003';
  process.env.JOBS_SECRET = 'content-atk-jobs-secret-at-least-32-chars-0004';
  process.env.SMTP_URL = 'smtp://127.0.0.1:1025';
  process.env.MAIL_FROM = 'Royal Racing <noreply@royal-racing.example>';
  pgDb = await createPgTestDb();
  db = pgDb.db;
  state.db = db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE import_previews, imports, venue_event_horses, venue_events, horse_jockeys, horse_titles, horses, jockeys, seats, stands, venues
    RESTART IDENTITY CASCADE
  `);
  await db.insert(users).values([
    { id: 'u-ca-admin', name: 'Admin', email: 'ca-adm@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-ca-cust', name: 'Cust', email: 'ca-cust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-ca-gate', name: 'Gate', email: 'ca-gate@example.com', emailVerified: true, role: 'gate', locale: 'en' },
    { id: 'u-ca-dem', name: 'Demoted', email: 'ca-dem@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]).onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });

  const [v] = await db.insert(venues).values({
    slug: 'atk-venue', nameEn: 'Attack Venue', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://example.com/v',
  }).returning();
  const [ve] = await db.insert(venueEvents).values({
    venueId: v!.id, year: 1990, kind: 'founding',
    titleEn: 'Init', titleJa: '初期', titleVi: 'Khoi tao',
    summaryEn: 'Sum', summaryJa: '要約', summaryVi: 'Tom',
    bodyEn: 'Body', bodyJa: '本文', bodyVi: 'Noi dung',
    featured: false, sourceUrl: 'https://example.com/e',
  }).returning();
  const [h] = await db.insert(horses).values({
    slug: 'atk-horse', name: 'Attack Horse', country: 'JP', foaledYear: 2020, sex: 'horse',
    starts: 4, wins: 2, recordAsOf: '2026-01-01', active: true, legend: false,
    silkPattern: 'spot', silkColorA: '#111111', silkColorB: '#eeeeee', sourceUrl: 'https://example.com/h',
  }).returning();
  const [j] = await db.insert(jockeys).values({
    slug: 'atk-jockey', name: 'Attack Jockey', country: 'JP',
    noteEn: 'Note', noteJa: 'メモ', noteVi: 'Ghi chu', sourceUrl: 'https://example.com/j',
  }).returning();
  venueId = v!.id;
  eventId = ve!.id;
  horseId = h!.id;
  jockeyId = j!.id;
});

const attackers: Array<{ label: string; viewer: Viewer | null }> = [
  { label: 'unauthenticated caller', viewer: null },
  { label: 'customer account', viewer: { id: 'u-ca-cust', name: 'Cust', email: 'ca-cust@example.com', emailVerified: true, role: 'customer', locale: 'en' } },
  { label: 'gate staff account', viewer: { id: 'u-ca-gate', name: 'Gate', email: 'ca-gate@example.com', emailVerified: true, role: 'gate', locale: 'en' } },
  { label: 'demoted admin with stale session', viewer: { id: 'u-ca-dem', name: 'Demoted', email: 'ca-dem@example.com', emailVerified: true, role: 'admin', locale: 'en' } },
];

describe('content and import Server Action authorization attack matrix', () => {
  it.each(attackers)('blocks all content/import actions and template endpoint for $label', async ({ viewer }) => {
    state.viewer = viewer;
    const before = await snapshotCounts();

    const venueFields = {
      locale: 'en', slug: 'evil-venue', name_en: 'Evil', name_ja: '', country: 'JP', region: 'Tokyo',
      timezone: 'Asia/Tokyo', lat: '35.6', lng: '139.4', surface: 'turf', direction: 'left',
      discipline: 'gallop', organiser: 'JRA', status: 'active', circumference_m: '2000', source_url: 'https://example.com/v',
    };
    expect((await createVenueAction(INITIAL_ADMIN_ACTION_STATE, makeForm(venueFields))).status).toBe('error');
    expect((await updateVenueAction(INITIAL_ADMIN_ACTION_STATE, makeForm({ ...venueFields, id: String(venueId), version: '1' }))).status).toBe('error');

    const eventFields = {
      locale: 'en', venueSlug: 'atk-venue', eventId: String(eventId), version: '1', year: '2001', on_date: '2001-05-01',
      kind: 'victory', title_en: 'Evil Event', title_ja: '悪', title_vi: 'Xau',
      summary_en: 'S', summary_ja: '要', summary_vi: 'T', body_en: 'B', body_ja: '本', body_vi: 'N',
      horse_slugs: '', source_url: 'https://example.com/e',
    };
    expect((await createVenueEventAction(INITIAL_ADMIN_ACTION_STATE, makeForm(eventFields))).status).toBe('error');
    expect((await updateVenueEventAction(INITIAL_ADMIN_ACTION_STATE, makeForm(eventFields))).status).toBe('error');

    const horseFields = {
      locale: 'en', id: String(horseId), version: '1', slug: 'evil-horse', name: 'Evil Horse', name_ja: '',
      country: 'JP', foaled_year: '2020', sex: 'horse', starts: '5', wins: '2', record_as_of: '2026-01-01',
      active: 'true', legend: 'false', silk_pattern: 'spot', silk_color_a: '#111111', silk_color_b: '#ffffff', source_url: 'https://example.com/h',
    };
    expect((await createHorseAction(INITIAL_ADMIN_ACTION_STATE, makeForm(horseFields))).status).toBe('error');
    expect((await updateHorseAction(INITIAL_ADMIN_ACTION_STATE, makeForm(horseFields))).status).toBe('error');

    const jockeyFields = {
      locale: 'en', id: String(jockeyId), version: '1', slug: 'evil-jockey', name: 'Evil Jockey', name_ja: '',
      country: 'JP', note_en: 'N', note_ja: 'メ', note_vi: 'G', source_url: 'https://example.com/j',
    };
    expect((await createJockeyAction(INITIAL_ADMIN_ACTION_STATE, makeForm(jockeyFields))).status).toBe('error');
    expect((await updateJockeyAction(INITIAL_ADMIN_ACTION_STATE, makeForm(jockeyFields))).status).toBe('error');

    const csvFile = new File(['slug,name\nfoo,bar\n'], 'attack.csv', { type: 'text/csv' });
    expect((await previewImportAction(INITIAL_IMPORT_ACTION_STATE, makeForm({ locale: 'en', datasetType: 'venues', file: csvFile }))).phase).toBe('error');
    expect((await commitImportAction(INITIAL_IMPORT_ACTION_STATE, makeForm({ locale: 'en', previewToken: 'fake', contentHash: '0'.repeat(64) }))).phase).toBe('error');

    const tplRes = await getTemplate(new Request('http://127.0.0.1:3200/api/admin/import/template?type=venues'));
    expect(tplRes.status).toBe(404);

    expect(await snapshotCounts()).toEqual(before);
  });

  it('allows admin to download sanitized CSV template that passes strict UTF-8 and formula safety', async () => {
    state.viewer = { id: 'u-ca-admin', name: 'Admin', email: 'ca-adm@example.com', emailVerified: true, role: 'admin', locale: 'en' };
    const tplRes = await getTemplate(new Request('http://127.0.0.1:3200/api/admin/import/template?type=venues'));
    expect(tplRes.status).toBe(200);
    expect(tplRes.headers.get('content-type')).toContain('text/csv');
    expect(tplRes.headers.get('x-content-type-options')).toBe('nosniff');
    const text = await tplRes.text();
    expect(text).toContain('sample-park');
    expect(text).not.toContain("'-");
  });
});
