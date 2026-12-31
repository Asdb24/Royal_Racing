import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { orders, raceDays, seats, stands, tickets, venues } from '@/db/schema';
import { isDemoMode } from '@/env';
import { standDisplayName } from '@/lib/stand-names';
import { requireActor } from '@/modules/access';
import type { Viewer } from '@/modules/identity';
import { loadPrimaryRaceName } from '@/modules/invoicing';
import { ticketCalendar, type CalendarLocale } from '@/modules/tickets';

const localeParamSchema = z.enum(['en', 'ja', 'vi']);
const notFound = () => NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });

async function loadCalendarTicketRow(database: Db, code: string) {
  const [row] = await database
    .select({
      code: tickets.code, status: tickets.status, holderId: tickets.holderId, ownerId: orders.userId,
      orderCode: orders.code, orderIsDemo: orders.isDemo, raceDayId: raceDays.id, startsAt: raceDays.firstRaceAt,
      venueNameEn: venues.nameEn, venueNameJa: venues.nameJa, venueRegion: venues.region,
      venueTimezone: venues.timezone, venueDirection: venues.direction, standCode: stands.code, standKind: stands.kind,
      row: seats.row, number: seats.number,
    })
    .from(tickets).innerJoin(orders, eq(tickets.orderId, orders.id))
    .innerJoin(raceDays, eq(tickets.raceDayId, raceDays.id)).innerJoin(venues, eq(raceDays.venueId, venues.id))
    .innerJoin(seats, eq(tickets.seatId, seats.id)).innerJoin(stands, eq(seats.standId, stands.id))
    .where(eq(tickets.code, code));
  return row ?? null;
}

export async function handleTicketCalendarRequest(
  request: Request,
  context: { code: string },
  deps: { db: Db; viewer: Viewer | null },
): Promise<NextResponse> {
  if (!deps.viewer) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const rawLocale = new URL(request.url).searchParams.get('locale');
  let locale: CalendarLocale = deps.viewer.locale;
  if (rawLocale !== null && rawLocale !== '') {
    const parsed = localeParamSchema.safeParse(rawLocale);
    if (!parsed.success) {
      return NextResponse.json({ error: 'INVALID_LOCALE' }, { status: 400, headers: { 'Cache-Control': 'private, no-store' } });
    }
    locale = parsed.data;
  }
  const row = await loadCalendarTicketRow(deps.db, context.code);
  if (row?.orderIsDemo && !isDemoMode()) return notFound();
  const isHolder = row !== null && row.holderId === deps.viewer.id;
  const isAdmin =
    row !== null &&
    (await requireActor(deps.db, deps.viewer, 'admin')).ok &&
    !(deps.viewer.isDemo && !row.orderIsDemo);
  if (!row || (!isHolder && !isAdmin) || row.status === 'cancelled') return notFound();

  const venueName = { en: row.venueNameEn, ja: row.venueNameJa ?? row.venueNameEn, vi: row.venueNameEn };
  const raceName = await loadPrimaryRaceName(deps.db, row.raceDayId, venueName);
  const includeOrderCode = row.ownerId === deps.viewer.id || isAdmin;
  const ics = ticketCalendar({
    code: row.code, raceName, venueName, venueRegion: row.venueRegion, venueTimezone: row.venueTimezone,
    standName: standDisplayName(row.standCode, row.venueDirection), seatLabel: row.standKind === 'reserved' ? `${row.row}${row.number}` : null,
    startsAt: row.startsAt, orderCode: includeOrderCode ? row.orderCode : undefined,
  }, locale);

  return new NextResponse(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="RoyalRacing-${row.code}.ics"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
