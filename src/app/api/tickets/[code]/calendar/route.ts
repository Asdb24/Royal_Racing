import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db, type Db } from '@/db/client';
import { orders, raceDays, seats, stands, tickets, venues } from '@/db/schema';
import { getViewer, type Viewer } from '@/modules/identity';
import { loadPrimaryRaceName, standDisplayName } from '@/modules/invoicing';
import { ticketCalendar, type CalendarLocale } from '@/modules/tickets';

export const dynamic = 'force-dynamic';
const localeParamSchema = z.enum(['en', 'ja', 'vi']);
const notFound = () => NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });

async function loadCalendarTicketRow(database: Db, code: string) {
  const [row] = await database
    .select({
      code: tickets.code, status: tickets.status, holderId: tickets.holderId, ownerId: orders.userId,
      orderCode: orders.code, raceDayId: raceDays.id, startsAt: raceDays.firstRaceAt,
      venueNameEn: venues.nameEn, venueNameJa: venues.nameJa, venueRegion: venues.region,
      venueTimezone: venues.timezone, standCode: stands.code, standKind: stands.kind,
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
  const isOwner = row !== null && row.holderId === deps.viewer.id && row.ownerId === deps.viewer.id;
  if (!row || (deps.viewer.role !== 'admin' && !isOwner) || row.status === 'cancelled') return notFound();

  const venueName = { en: row.venueNameEn, ja: row.venueNameJa ?? row.venueNameEn, vi: row.venueNameEn };
  const raceName = await loadPrimaryRaceName(deps.db, row.raceDayId, venueName);
  const ics = ticketCalendar({
    code: row.code, raceName, venueName, venueRegion: row.venueRegion, venueTimezone: row.venueTimezone,
    standName: standDisplayName(row.standCode), seatLabel: row.standKind === 'reserved' ? `${row.row}${row.number}` : null,
    startsAt: row.startsAt, orderCode: row.orderCode,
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

export async function GET(request: Request, context: { params: Promise<{ code: string }> }): Promise<NextResponse> {
  const { code } = await context.params;
  const database = db();
  return handleTicketCalendarRequest(request, { code }, { db: database, viewer: await getViewer(database, request.headers) });
}
