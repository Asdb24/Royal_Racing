import { drizzle } from 'drizzle-orm/node-postgres';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { users } from '@/db/schema';
import type { PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { commitCsvImport, previewCsvImport } from './index';

export const VENUE_HEADER =
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
export const RACE_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

export const encodeCsv = (header: string, ...rows: string[]) => new TextEncoder().encode(`${[header, ...rows].join('\n')}\n`);

export function venueRow(slug: string, { timezone = 'Asia/Tokyo', status = 'active' } = {}): string {
  return `${slug},${slug} Racecourse,,JP,Tokyo,${timezone},35.66,139.48,turf,left,gallop,JRA,${status},2083,https://example.com/${slug}`;
}

export function raceRow(slug: string, venue: string, onDate: string, { grade = 'G1', start = '15:40' } = {}): string {
  return `${slug},${slug},,${venue},${onDate},confirmed,${grade},,,turf,2400,false,${start},https://example.com/${slug}`;
}

export async function addImportAdmin(db: Db, id: string): Promise<Viewer> {
  const admin = { id, name: 'Import Admin', email: `${id}@example.com`, emailVerified: true, role: 'admin', locale: 'en' } as const;
  await db.insert(users).values(admin).onConflictDoUpdate({ target: users.id, set: { role: 'admin' } });
  return admin;
}

type PreviewInput = Omit<Parameters<typeof previewCsvImport>[2], 'originalFilename'>;

/** What the admin sends to commit the preview they were shown. */
export async function previewForCommit(db: Db, admin: Viewer, input: PreviewInput) {
  const preview = await previewCsvImport(db, admin, { originalFilename: 'upload.csv', ...input });
  if (!preview.ok) throw new Error(`Preview refused: ${preview.error}`);
  const { previewToken, contentHash } = preview.value;
  if (!previewToken || !contentHash) throw new Error(`Preview cannot be committed: ${JSON.stringify(preview.value)}`);
  return { previewToken, expectedHash: contentHash };
}

export async function importCsv(db: Db, admin: Viewer, input: PreviewInput): Promise<void> {
  const result = await commitCsvImport(db, admin, await previewForCommit(db, admin, input));
  if (!result.ok) throw new Error(`Import refused: ${JSON.stringify(result.error)}`);
}

/** Runs `during` while another connection keeps the locks that `lock` took. */
export async function whileAnotherConnectionHolds<T>(pgDb: PgTestDb, lock: (tx: Db) => Promise<unknown>, during: (release: () => Promise<void>) => Promise<T>): Promise<T> {
  const client = await pgDb.pool.connect();
  let open = true;
  const release = async () => {
    if (!open) return;
    open = false;
    await client.query('ROLLBACK');
  };
  try {
    await client.query('BEGIN');
    await lock(drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db);
    return await during(release);
  } finally {
    await release();
    client.release();
  }
}

/** Whether the work is still waiting after half a second, which is far longer than it needs. */
export async function isStillWaiting(work: Promise<unknown>): Promise<boolean> {
  const waiting = Symbol('waiting');
  const first = await Promise.race([work, new Promise((resolve) => setTimeout(() => resolve(waiting), 500))]);
  return first === waiting;
}
