import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import { countUserDayTickets, getLimits } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { loadPrimaryRaceName } from '@/modules/invoicing';
import { maskEmail, previewTransferByToken, type TransferPreview } from '@/modules/tickets';

export interface TransferInvitePageData {
  token: string;
  preview: TransferPreview | null;
  raceNameEn: string;
  raceNameJa: string | null;
  raceDayStatus: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  venueSlug: string;
  venueSurface: readonly ('turf' | 'dirt' | 'synthetic' | 'jump')[];
  venueDirection: 'left' | 'right' | 'straight';
  nowIso: string;
  viewerCurrentEmailMasked: string | null;
  viewerIsDemo: boolean;
  atDailyLimit: boolean;
  dailyLimit: number;
}

function emptyInvitePageData(
  token: string,
  now: Date,
  viewerIsDemo: boolean,
  viewerCurrentEmailMasked: string | null,
): TransferInvitePageData {
  return {
    token,
    preview: null,
    raceNameEn: '',
    raceNameJa: null,
    raceDayStatus: 'on_sale',
    venueSlug: '',
    venueSurface: ['dirt'],
    venueDirection: 'left',
    nowIso: now.toISOString(),
    viewerCurrentEmailMasked,
    viewerIsDemo,
    atDailyLimit: false,
    dailyLimit: 6,
  };
}

async function checkRecipientDailyLimit(
  database: ReturnType<typeof db>,
  viewer: Viewer | null,
  preview: TransferPreview,
  raceDayId: number,
  raceDayStatus: string,
  now: Date,
  ticketsPerDay: number,
): Promise<boolean> {
  if (
    !viewer ||
    raceDayId <= 0 ||
    preview.viewerMatch !== 'matched' ||
    preview.effectiveStatus !== 'pending' ||
    raceDayStatus === 'cancelled' ||
    raceDayStatus === 'finished' ||
    preview.eventSummary.firstRaceAt.getTime() <= now.getTime()
  ) {
    return false;
  }
  const count = await countUserDayTickets(database, viewer.id, raceDayId, now);
  return count + 1 > ticketsPerDay;
}

async function loadInviteEventMeta(
  database: ReturnType<typeof db>,
  raceDaySlug: string,
  venueNameEn: string,
  venueNameJa: string | null,
) {
  const [dayRow] = await database
    .select({
      raceDayId: raceDays.id,
      raceDayStatus: raceDays.status,
      venueSlug: venues.slug,
      surface: venues.surface,
      direction: venues.direction,
    })
    .from(raceDays)
    .innerJoin(venues, eq(venues.id, raceDays.venueId))
    .where(eq(raceDays.slug, raceDaySlug));

  const fallback = { en: venueNameEn, ja: venueNameJa ?? venueNameEn, vi: venueNameEn };
  const raceDayId = dayRow?.raceDayId ?? 0;
  const [primaryRace, limits] = await Promise.all([
    raceDayId > 0 ? loadPrimaryRaceName(database, raceDayId, fallback) : Promise.resolve(fallback),
    getLimits(database),
  ]);
  return {
    dayRow,
    raceDayId,
    raceDayStatus: dayRow?.raceDayStatus ?? ('on_sale' as const),
    primaryRace,
    ticketsPerDay: limits.ticketsPerDay,
  };
}

export async function loadTransferInvitePageData(
  token: string,
  viewer: Viewer | null,
): Promise<TransferInvitePageData> {
  const database = db();
  const now = new Date();
  const viewerIsDemo = Boolean(viewer?.isDemo);
  const viewerCurrentEmailMasked = viewer ? maskEmail(viewer.email) : null;
  const preview = await previewTransferByToken(database, token, viewer);
  if (!preview) {
    return emptyInvitePageData(token, now, viewerIsDemo, viewerCurrentEmailMasked);
  }

  const meta = await loadInviteEventMeta(
    database,
    preview.eventSummary.raceDaySlug,
    preview.eventSummary.venueNameEn,
    preview.eventSummary.venueNameJa,
  );
  const atDailyLimit = await checkRecipientDailyLimit(
    database,
    viewer,
    preview,
    meta.raceDayId,
    meta.raceDayStatus,
    now,
    meta.ticketsPerDay,
  );

  return {
    token,
    preview,
    raceNameEn: meta.primaryRace.en,
    raceNameJa:
      meta.primaryRace.ja === meta.primaryRace.en || meta.primaryRace.ja === preview.eventSummary.venueNameJa
        ? null
        : meta.primaryRace.ja,
    raceDayStatus: meta.raceDayStatus,
    venueSlug: meta.dayRow?.venueSlug ?? '',
    venueSurface: meta.dayRow?.surface ?? ['dirt'],
    venueDirection: meta.dayRow?.direction ?? 'left',
    nowIso: now.toISOString(),
    viewerCurrentEmailMasked,
    viewerIsDemo,
    atDailyLimit,
    dailyLimit: meta.ticketsPerDay,
  };
}
