import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, stands, users, venues, waitlistEntries } from '@/db/schema';
import { isDemoMode } from '@/env';
import { standDisplayName } from '@/lib/stand-names';
import { getLimits, getPhase7Limits } from '@/modules/booking';
import { formatInvoiceMoney, type Locale } from '@/modules/invoicing';
import { advanceWaitlistForStand } from '@/modules/waitlist';
import { formatMailDateTime } from './format-datetime';
import { isSuppressedDemoEmail } from './guard';
import type { Mailer } from './templates';
import {
  waitlistCancelledMail,
  waitlistOfferMail,
  waitlistSkippedMail,
} from './waitlist-mails';

export interface WaitlistMailHandlerDeps {
  db: Db;
  mailer: Mailer;
  siteUrl: string;
}

const localeUrl = (siteUrl: string, locale: Locale, pathname: string) =>
  `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;

async function loadWaitlistMailContext(db: Db, entryId: number) {
  const [row] = await db
    .select({
      id: waitlistEntries.id,
      status: waitlistEntries.status,
      quantity: waitlistEntries.quantity,
      offeredPriceMinor: waitlistEntries.offeredPriceMinor,
      currency: waitlistEntries.currency,
      offerExpiresAt: waitlistEntries.offerExpiresAt,
      userName: users.name,
      userEmail: users.email,
      userLocale: users.locale,
      raceDaySlug: raceDays.slug,
      onDate: raceDays.onDate,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      venueDirection: venues.direction,
      venueTimezone: venues.timezone,
      standCode: stands.code,
    })
    .from(waitlistEntries)
    .innerJoin(users, eq(waitlistEntries.userId, users.id))
    .innerJoin(raceDays, eq(waitlistEntries.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .innerJoin(stands, eq(waitlistEntries.standId, stands.id))
    .where(eq(waitlistEntries.id, entryId));
  if (!row || isSuppressedDemoEmail(row.userEmail)) return null;
  const locale = row.userLocale;
  const venue = locale === 'ja' ? (row.venueNameJa ?? row.venueNameEn) : row.venueNameEn;
  const stand = standDisplayName(row.standCode, row.venueDirection)[locale];
  return { ...row, locale, venue, stand };
}

export async function handleAdvanceWaitlist(
  deps: WaitlistMailHandlerDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const raceDayId = Number(payload.raceDayId);
  const standId = Number(payload.standId);
  if (!Number.isInteger(raceDayId) || raceDayId <= 0 || !Number.isInteger(standId) || standId <= 0) {
    return;
  }
  // Demo visitors must never lock seats of a live sale, so a job that does not say otherwise serves real visitors.
  const isDemo = payload.isDemo === true;
  if (isDemo && !isDemoMode()) return;
  await advanceWaitlistForStand(deps.db, raceDayId, standId, { isDemo });
}

export async function handleWaitlistOfferMail(
  deps: WaitlistMailHandlerDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const row = await loadWaitlistMailContext(deps.db, Number(payload.entryId));
  if (!row || row.status !== 'offered' || row.offeredPriceMinor === null || !row.offerExpiresAt) return;
  const minutes = typeof payload.minutes === 'number'
    ? payload.minutes
    : (await getPhase7Limits(deps.db)).waitlistOfferMinutes;
  const content = waitlistOfferMail(row.locale, {
    name: row.userName,
    venue: row.venue,
    date: row.onDate,
    stand: row.stand,
    quantity: row.quantity,
    priceFormatted: formatInvoiceMoney(row.offeredPriceMinor, row.currency, row.locale),
    minutes,
    expiresAt: formatMailDateTime(row.offerExpiresAt, row.venueTimezone, row.locale),
    includesWheelchairSeats: payload.includesWheelchairSeats === true,
    claimUrl: localeUrl(deps.siteUrl, row.locale, '/account/waitlist'),
  });
  await deps.mailer.send({ to: row.userEmail, ...content });
}

export async function handleWaitlistSkippedMail(
  deps: WaitlistMailHandlerDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const row = await loadWaitlistMailContext(deps.db, Number(payload.entryId));
  if (!row) return;
  const limit = typeof payload.limit === 'number'
    ? payload.limit
    : (await getLimits(deps.db)).ticketsPerDay;
  const content = waitlistSkippedMail(row.locale, {
    name: row.userName,
    venue: row.venue,
    date: row.onDate,
    stand: row.stand,
    quantity: row.quantity,
    limit,
    waitlistUrl: localeUrl(deps.siteUrl, row.locale, '/account/waitlist'),
  });
  await deps.mailer.send({ to: row.userEmail, ...content });
}

export async function handleWaitlistCancelledMail(
  deps: WaitlistMailHandlerDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const row = await loadWaitlistMailContext(deps.db, Number(payload.entryId));
  if (!row) return;
  const content = waitlistCancelledMail(row.locale, {
    name: row.userName,
    venue: row.venue,
    date: row.onDate,
    stand: row.stand,
    raceDayUrl: localeUrl(deps.siteUrl, row.locale, `/race-days/${row.raceDaySlug}`),
  });
  await deps.mailer.send({ to: row.userEmail, ...content });
}
