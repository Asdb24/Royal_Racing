import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { lotteries, lotteryEntries, raceDays, stands, users, venues } from '@/db/schema';
import { formatShortDate } from '@/lib/dates';
import { standDisplayName } from '@/lib/stand-names';
import type { Locale } from '@/modules/invoicing';
import { ballotExpiredMail, ballotLostMail, ballotWonMail } from './ballot-mails';
import { formatMailDateTime } from './format-datetime';
import { isSuppressedDemoEmail } from './guard';
import type { Mailer } from './templates';

export interface BallotMailHandlerDeps {
  db: Db;
  mailer: Mailer;
  siteUrl: string;
}

const localeUrl = (siteUrl: string, locale: Locale, pathname: string) =>
  `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;

async function loadBallotMailContext(deps: BallotMailHandlerDeps, entryId: number) {
  const [row] = await deps.db
    .select({
      lotteryId: lotteryEntries.lotteryId,
      standCode: stands.code,
      quantity: lotteryEntries.quantity,
      claimExpiresAt: lotteryEntries.claimExpiresAt,
      claimEndsAt: lotteries.claimEndsAt,
      claimWindowHours: lotteries.claimWindowHours,
      userName: users.name,
      userEmail: users.email,
      userLocale: users.locale,
      raceDaySlug: raceDays.slug,
      onDate: raceDays.onDate,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      venueDirection: venues.direction,
      venueTimezone: venues.timezone,
    })
    .from(lotteryEntries)
    .innerJoin(lotteries, eq(lotteryEntries.lotteryId, lotteries.id))
    .innerJoin(users, eq(lotteryEntries.userId, users.id))
    .innerJoin(raceDays, eq(lotteryEntries.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .innerJoin(stands, eq(lotteryEntries.standId, stands.id))
    .where(eq(lotteryEntries.id, entryId));
  if (!row || isSuppressedDemoEmail(row.userEmail)) return null;
  const venue = row.userLocale === 'ja' ? (row.venueNameJa ?? row.venueNameEn) : row.venueNameEn;
  const stand = standDisplayName(row.standCode, row.venueDirection)[row.userLocale];
  return { ...row, venue, stand };
}

export async function handleBallotWonMail(deps: BallotMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const row = await loadBallotMailContext(deps, Number(payload.entryId));
  if (!row) return;
  const claimAt = typeof payload.claimExpiresAt === 'string'
    ? payload.claimExpiresAt
    : (row.claimExpiresAt ?? row.claimEndsAt);
  const claimEnds = claimAt ? formatMailDateTime(claimAt, row.venueTimezone, row.userLocale) : '';
  const content = ballotWonMail(row.userLocale, {
    name: row.userName, venue: row.venue, date: row.onDate, stand: row.stand,
    quantity: Number(payload.quantity ?? row.quantity), claimEnds,
    chooseSeatsUrl: localeUrl(deps.siteUrl, row.userLocale, `/race-days/${row.raceDaySlug}`),
  });
  await deps.mailer.send({ to: row.userEmail, ...content });
}

export async function handleBallotLostMail(deps: BallotMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const row = await loadBallotMailContext(deps, Number(payload.entryId));
  if (!row) return;
  const reason = payload.reason === 'sales_closed' ? 'sales_closed' : 'capacity';
  const content = ballotLostMail(row.userLocale, {
    name: row.userName, venue: row.venue, date: row.onDate, stand: row.stand,
    quantity: Number(payload.quantity ?? row.quantity), reason,
    generalSaleAt: row.claimEndsAt
      ? formatMailDateTime(row.claimEndsAt, row.venueTimezone, row.userLocale)
      : formatShortDate(row.onDate, row.userLocale),
    proofUrl: localeUrl(deps.siteUrl, row.userLocale, `/ballot/${row.lotteryId}/proof`),
  });
  await deps.mailer.send({ to: row.userEmail, ...content });
}

export async function handleBallotExpiredMail(deps: BallotMailHandlerDeps, payload: Record<string, unknown>): Promise<void> {
  const row = await loadBallotMailContext(deps, Number(payload.entryId));
  if (!row) return;
  const content = ballotExpiredMail(row.userLocale, {
    name: row.userName, venue: row.venue, stand: row.stand,
    quantity: Number(payload.quantity ?? row.quantity),
    hours: Number(payload.hours ?? row.claimWindowHours),
    raceDayUrl: localeUrl(deps.siteUrl, row.userLocale, `/race-days/${row.raceDaySlug}`),
  });
  await deps.mailer.send({ to: row.userEmail, ...content });
}
