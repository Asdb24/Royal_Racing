import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { sql } from 'drizzle-orm';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db, queryRows } from '@/db/client';
import { isDemoMode } from '@/env';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import { getPublicLotteryList, listUserBallotEntries } from '@/modules/ballot';
import { getViewer } from '@/modules/identity';
import { BallotListSection, BallotMyEntriesSection } from '@/ui/ballot';
import { PageTransition } from '@/ui/page-transition';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'ballot.meta' });
  return {
    ...buildPageMetadata({
      locale,
      pathname: '/ballot',
      title: t('title'),
      description: t('description'),
    }),
    robots: { index: false, follow: false },
  };
}

async function loadPendingOrderCodes(
  database: ReturnType<typeof db>,
  userId: string,
  entryIds: readonly number[],
): Promise<Record<number, string>> {
  if (entryIds.length === 0) return {};
  const idList = sql.join(entryIds.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{ lottery_entry_id: number; code: string }>(
    database,
    sql`
      SELECT lottery_entry_id, code
      FROM orders
      WHERE user_id = ${userId}
        AND status = 'pending'
        AND expires_at > clock_timestamp()
        AND lottery_entry_id IN (${idList})
      ORDER BY id DESC
    `,
  );
  const out: Record<number, string> = {};
  for (const row of rows) {
    const eid = Number(row.lottery_entry_id);
    if (!(eid in out)) out[eid] = row.code;
  }
  return out;
}

async function loadVenueTimezones(
  database: ReturnType<typeof db>,
  raceDayIds: readonly number[],
): Promise<Record<number, string>> {
  const uniqueIds = [...new Set(raceDayIds)];
  if (uniqueIds.length === 0) return {};
  const idList = sql.join(uniqueIds.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{ id: number; timezone: string }>(
    database,
    sql`
      SELECT rd.id, v.timezone
      FROM race_days rd
      JOIN venues v ON v.id = rd.venue_id
      WHERE rd.id IN (${idList})
    `,
  );
  const out: Record<number, string> = {};
  for (const row of rows) {
    out[Number(row.id)] = row.timezone;
  }
  return out;
}

export default async function BallotPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const database = db();
  const hdrs = await headers();
  const hasSessionCookie = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(
    hdrs.get('cookie') ?? '',
  );
  const viewer = hasSessionCookie ? await getViewer(database, hdrs) : null;

  const [tPage, tStands, lotteries, userEntries, clockRows] = await Promise.all([
    getTranslations({ locale, namespace: 'ballot.page' }),
    getTranslations({ locale, namespace: 'common.course.stands' }),
    getPublicLotteryList(database, { viewerId: viewer?.id, includeCompleted: true }),
    viewer ? listUserBallotEntries(database, viewer.id) : Promise.resolve([]),
    queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`),
  ]);

  const now = new Date(clockRows[0]!.now);
  const wonEntryIds = userEntries
    .filter((e) => e.status === 'won')
    .map((e) => e.entryId);
  const raceDayIds = [
    ...lotteries.map((l) => l.raceDayId),
    ...userEntries.map((e) => e.raceDayId),
  ];
  const [pendingOrderCodeByEntryId, timezoneByRaceDayId] = await Promise.all([
    viewer ? loadPendingOrderCodes(database, viewer.id, wonEntryIds) : Promise.resolve({}),
    loadVenueTimezones(database, raceDayIds),
  ]);

  const standLabels: Record<string, string> = {
    bend: tStands('bend'),
    main: tStands('main'),
    finish: tStands('finish'),
    standing: tStands('standing'),
  };

  const active = lotteries.filter(
    (l) => l.status === 'scheduled' || l.status === 'open' || l.status === 'claim_window',
  );
  const past = lotteries.filter((l) => l.status === 'completed' || l.status === 'cancelled');

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1040px,100%-36px)] space-y-10 py-8 min-[900px]:w-[min(1040px,100%-48px)] min-[900px]:py-12">
        <header className="space-y-3">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
            {tPage('heading')}
          </h1>
          <p className="rr-prose text-base text-muted">{tPage('intro')}</p>
        </header>

        <BallotMyEntriesSection
          entries={userEntries}
          standLabels={standLabels}
          pendingOrderCodeByEntryId={pendingOrderCodeByEntryId}
          timezoneByRaceDayId={timezoneByRaceDayId}
          signedIn={Boolean(viewer)}
          now={now}
          locale={locale}
        />

        <BallotListSection
          active={active}
          past={past}
          timezoneByRaceDayId={timezoneByRaceDayId}
          signedIn={Boolean(viewer)}
          viewerIsDemo={viewer?.isDemo === true}
          showDemoTags={isDemoMode()}
          locale={locale}
        />
      </div>
    </PageTransition>
  );
}
