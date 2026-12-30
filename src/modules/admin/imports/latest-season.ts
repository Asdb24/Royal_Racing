import { max } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { races } from '@/db/schema';

/** The newest season with races, offered first when an admin imports a season file. */
export async function getLatestSeason(db: Db): Promise<number | null> {
  const [row] = await db.select({ season: max(races.season) }).from(races);
  return row?.season ?? null;
}
