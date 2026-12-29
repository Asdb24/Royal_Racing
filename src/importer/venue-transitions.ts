import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands } from '@/db/schema';
import type { VenueTransitionIssue } from './errors';
import type { ExistingVenues, VenuePlan } from './venues';

export interface LineVenueTransitionIssue {
  line: number;
  issue: VenueTransitionIssue;
}

export async function validateVenueTransitions(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
): Promise<LineVenueTransitionIssue[]> {
  const issues: LineVenueTransitionIssue[] = [];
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
        issues.push({
          line: entry.line,
          issue: {
            code: 'VENUE_HAS_FUTURE_ON_SALE_DAYS',
            venueSlug: r.slug,
            targetStatus: r.status,
            count: future!.count,
          },
        });
      }
    }
    if (cur.country !== r.country) {
      const [standCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(raceDayStands)
        .innerJoin(raceDays, eq(raceDayStands.raceDayId, raceDays.id))
        .where(eq(raceDays.venueId, cur.id));
      if ((standCount?.count ?? 0) > 0) {
        issues.push({
          line: entry.line,
          issue: {
            code: 'VENUE_COUNTRY_HAS_PRICED_STANDS',
            venueSlug: r.slug,
            fromCountry: cur.country,
            toCountry: r.country,
            count: standCount!.count,
          },
        });
      }
    }
  }
  return issues;
}
