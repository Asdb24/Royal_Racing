import { and, eq, inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays, seatClaims, seats, stands, venues } from '@/db/schema';
import type { Locale } from '@/i18n/routing';
import { standDisplayName } from '@/lib/stand-names';
import { getLimits, getPhase7Limits } from '@/modules/booking';
import { listUserWaitlist, type WaitlistEntryView } from '@/modules/waitlist';
import type {
  RaceDayWaitlistData,
  WaitlistEntryDetail,
  WaitlistHeldSeat,
} from '@/ui/waitlist/types';

export interface UserWaitlistDetailsResult {
  entries: WaitlistEntryDetail[];
  serverTimeIso: string;
  waitlistOfferMinutes: number;
}

interface DayMeta {
  status: WaitlistEntryDetail['raceDayStatus'];
  firstRaceAt: Date;
  venueTimezone: string;
}

function indexHeldSeats(
  claimRows: ReadonlyArray<{ waitlistEntryId: number | null; row: string; number: number; type: WaitlistHeldSeat['type'] }>,
): Map<number, WaitlistHeldSeat[]> {
  const heldSeatsByEntry = new Map<number, WaitlistHeldSeat[]>();
  for (const row of claimRows) {
    if (row.waitlistEntryId === null) continue;
    const list = heldSeatsByEntry.get(row.waitlistEntryId) ?? [];
    list.push({ row: row.row, number: row.number, type: row.type });
    heldSeatsByEntry.set(row.waitlistEntryId, list);
  }
  for (const list of heldSeatsByEntry.values()) {
    list.sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number);
  }
  return heldSeatsByEntry;
}

async function loadExtraMeta(
  database: Db,
  entries: readonly WaitlistEntryView[],
): Promise<{
  dayMeta: Map<number, DayMeta>;
  standKinds: Map<number, 'reserved' | 'general'>;
  heldSeatsByEntry: Map<number, WaitlistHeldSeat[]>;
}> {
  const dayIds = [...new Set(entries.map((e) => e.raceDayId))];
  const standIds = [...new Set(entries.map((e) => e.standId))];
  const offeredIds = entries.filter((e) => e.status === 'offered').map((e) => e.id);

  const [dayRows, standRows, claimRows] = await Promise.all([
    dayIds.length > 0
      ? database
          .select({ id: raceDays.id, status: raceDays.status, firstRaceAt: raceDays.firstRaceAt, venueTimezone: venues.timezone })
          .from(raceDays)
          .innerJoin(venues, sql`${venues.id} = ${raceDays.venueId}`)
          .where(inArray(raceDays.id, dayIds))
      : Promise.resolve([]),
    standIds.length > 0
      ? database.select({ id: stands.id, kind: stands.kind }).from(stands).where(inArray(stands.id, standIds))
      : Promise.resolve([]),
    offeredIds.length > 0
      ? database
          .select({ waitlistEntryId: seatClaims.waitlistEntryId, row: seats.row, number: seats.number, type: seats.type })
          .from(seatClaims)
          .innerJoin(seats, sql`${seats.id} = ${seatClaims.seatId}`)
          .where(and(inArray(seatClaims.waitlistEntryId, offeredIds), eq(seatClaims.state, 'waitlist_held')))
      : Promise.resolve([]),
  ]);

  const dayMeta = new Map(dayRows.map((r) => [r.id, { status: r.status, firstRaceAt: r.firstRaceAt, venueTimezone: r.venueTimezone }]));
  const standKinds = new Map(standRows.map((r) => [r.id, r.kind]));
  return { dayMeta, standKinds, heldSeatsByEntry: indexHeldSeats(claimRows) };
}

function toEntryDetail(
  entry: WaitlistEntryView,
  meta: Awaited<ReturnType<typeof loadExtraMeta>>,
  locale: Locale,
  nowMs: number,
  salesCloseMinutes: number,
): WaitlistEntryDetail {
  const day = meta.dayMeta.get(entry.raceDayId);
  const standKind = meta.standKinds.get(entry.standId) ?? (entry.standCode === 'standing' ? 'general' : 'reserved');
  const heldSeats = meta.heldSeatsByEntry.get(entry.id) ?? [];
  const salesClosed = day
    ? day.status !== 'on_sale' || day.firstRaceAt.getTime() - salesCloseMinutes * 60_000 <= nowMs
    : true;

  return {
    id: entry.id,
    raceDayId: entry.raceDayId,
    raceDaySlug: entry.raceDaySlug,
    onDate: entry.onDate,
    venueNameEn: entry.venueNameEn,
    venueNameJa: entry.venueNameJa,
    venueTimezone: day?.venueTimezone ?? 'UTC',
    raceDayStatus: day?.status ?? 'closed',
    salesClosed,
    standId: entry.standId,
    standCode: entry.standCode,
    standKind,
    standName: standDisplayName(entry.standCode, entry.venueDirection)[locale],
    quantity: entry.quantity,
    status: entry.status,
    position: entry.position,
    offeredPriceMinor: entry.offeredPriceMinor,
    currency: entry.currency,
    offerExpiresAtIso: entry.offerExpiresAt ? entry.offerExpiresAt.toISOString() : null,
    orderCode: entry.orderCode,
    heldSeats,
    includesWheelchairSeats: heldSeats.some((s) => s.type === 'wheelchair' || s.type === 'companion'),
    isDemo: entry.isDemo,
    createdAtIso: entry.createdAt.toISOString(),
    resolvedAtIso: entry.resolvedAt ? entry.resolvedAt.toISOString() : null,
  };
}

function rankForSort(entry: WaitlistEntryDetail, nowMs: number): number {
  if (entry.status === 'offered') {
    const active =
      entry.raceDayStatus === 'on_sale' &&
      !entry.salesClosed &&
      entry.offerExpiresAtIso !== null &&
      Date.parse(entry.offerExpiresAtIso) > nowMs;
    return active ? 0 : 2;
  }
  return entry.status === 'waiting' ? 1 : 2;
}

export async function loadUserWaitlistDetails(
  database: Db,
  userId: string,
  locale: Locale,
): Promise<UserWaitlistDetailsResult> {
  const [clockRows, limits, phase7, rawEntries] = await Promise.all([
    queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`),
    getLimits(database),
    getPhase7Limits(database),
    listUserWaitlist(database, userId),
  ]);
  const now = new Date(clockRows[0]!.now);
  const nowMs = now.getTime();
  if (rawEntries.length === 0) {
    return {
      entries: [],
      serverTimeIso: now.toISOString(),
      waitlistOfferMinutes: phase7.waitlistOfferMinutes,
    };
  }
  const meta = await loadExtraMeta(database, rawEntries);
  const entries = rawEntries
    .map((entry) => toEntryDetail(entry, meta, locale, nowMs, limits.salesCloseMinutes))
    .sort((a, b) => rankForSort(a, nowMs) - rankForSort(b, nowMs));
  return {
    entries,
    serverTimeIso: now.toISOString(),
    waitlistOfferMinutes: phase7.waitlistOfferMinutes,
  };
}

export async function loadRaceDayWaitlistDetails(
  database: Db,
  input: { raceDayId: number; viewerId?: string; locale: Locale },
): Promise<RaceDayWaitlistData> {
  if (!input.viewerId) {
    const [clockRows, phase7] = await Promise.all([
      queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`),
      getPhase7Limits(database),
    ]);
    return {
      waitlistOfferMinutes: phase7.waitlistOfferMinutes,
      serverTimeIso: new Date(clockRows[0]!.now).toISOString(),
      activeByStandCode: {},
    };
  }
  const details = await loadUserWaitlistDetails(database, input.viewerId, input.locale);
  const activeByStandCode: RaceDayWaitlistData['activeByStandCode'] = {};
  for (const entry of details.entries) {
    if (entry.raceDayId !== input.raceDayId) continue;
    if (entry.status !== 'waiting' && entry.status !== 'offered') continue;
    activeByStandCode[entry.standCode] = entry;
  }
  return {
    waitlistOfferMinutes: details.waitlistOfferMinutes,
    serverTimeIso: details.serverTimeIso,
    activeByStandCode,
  };
}
