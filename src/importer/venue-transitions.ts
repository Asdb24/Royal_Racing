import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands } from '@/db/schema';
import type { ExistingVenues, VenuePlan } from './venues';

export async function validateVenueTransitions(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
): Promise<string[]> {
  const errors: string[] = [];
  for (const entry of venuePlan.toWrite) {
    const r = entry.data;
    const cur = existing.bySlug.get(r.slug);
    if (!cur) continue;
    if (cur.status !== r.status && (r.status === 'closed' || r.status === 'suspended')) {
      const [future] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(raceDays)
        .where(
          and(
            eq(raceDays.venueId, cur.id),
            eq(raceDays.status, 'on_sale'),
            sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${cur.timezone})::date`,
          ),
        );
      if ((future?.count ?? 0) > 0) {
        errors.push(
          `venues.csv dòng ${entry.line}: không thể chuyển "${r.slug}" sang ${r.status} khi còn ${future!.count} ngày đua on_sale trong tương lai`,
        );
      }
    }
    if (cur.country !== r.country) {
      const [standCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(raceDayStands)
        .innerJoin(raceDays, eq(raceDayStands.raceDayId, raceDays.id))
        .where(eq(raceDays.venueId, cur.id));
      if ((standCount?.count ?? 0) > 0) {
        errors.push(
          `venues.csv dòng ${entry.line}: không thể đổi country của "${r.slug}" từ ${cur.country} sang ${r.country} khi đã có ${standCount!.count} mức giá khán đài`,
        );
      }
    }
  }
  return errors;
}
