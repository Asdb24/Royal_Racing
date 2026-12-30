import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { AdminRaceDayDetail } from '@/modules/admin';
import type { AdminLotteryDetail } from '@/modules/ballot';
import { formatBallotDateTime, shortenHash } from '@/ui/ballot/ballot-format';
import { buttonClasses } from '@/ui/button';
import { RaceDayBallotActionsShell } from './race-day-ballot-actions-shell';

export interface RaceDayBallotPanelProps {
  day: AdminRaceDayDetail;
  lottery: AdminLotteryDetail | null;
  demoBlocked: boolean;
  viewerIsDemo: boolean;
  defaultClaimHours: number;
  now: Date;
  locale: Locale;
}

function computeDefaultWindow(now: Date, firstRaceAt: Date, salesCloseMinutes: number): {
  defaultOpens: Date;
  defaultCloses: Date;
} {
  const cutoffMs = firstRaceAt.getTime() - salesCloseMinutes * 60_000;
  const maxCloseMs = cutoffMs - 60_000;
  const idealCloseMs = Math.min(now.getTime() + 25 * 3_600_000, maxCloseMs - 3_600_000);
  const defaultClosesMs = Math.max(now.getTime() + 120_000, Math.min(idealCloseMs, maxCloseMs));
  const idealOpenMs = now.getTime() + 3_600_000;
  const defaultOpensMs =
    idealOpenMs < defaultClosesMs ? idealOpenMs : Math.max(now.getTime(), defaultClosesMs - 60_000);
  return {
    defaultOpens: new Date(defaultOpensMs),
    defaultCloses: new Date(Math.max(defaultOpensMs + 60_000, defaultClosesMs)),
  };
}

function LotteryEntriesTable({ lottery }: { lottery: AdminLotteryDetail }) {
  const t = useTranslations('ballot.admin');
  const tStands = useTranslations('admin.stands');

  return (
    <div className="space-y-3 border-t border-rule pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="admin-ballot-entries-heading" className="text-[1.2rem] font-semibold text-ink">
          {t('entriesTableHeading')}
        </h3>
        <p className="text-base font-medium text-muted tabular-nums">
          {t('totalsLabel', {
            entries: lottery.totalEntries,
            tickets: lottery.totalRequestedTickets,
          })}
        </p>
      </div>
      <div tabIndex={0} role="group" aria-labelledby="admin-ballot-entries-heading" className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-base">
          <thead>
            <tr className="border-b-2 border-ink">
              <th scope="col" className="py-2 pr-4 font-semibold text-ink">{t('colStand')}</th>
              <th scope="col" className="py-2 pr-4 font-semibold text-ink">{t('colCapacity')}</th>
              <th scope="col" className="py-2 pr-4 font-semibold text-ink">{t('colEntries')}</th>
              <th scope="col" className="py-2 pr-4 font-semibold text-ink">{t('colRequested')}</th>
              <th scope="col" className="py-2 pr-4 font-semibold text-ink">{t('colWinners')}</th>
              <th scope="col" className="py-2 font-semibold text-ink">{t('colWinningTickets')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {lottery.stands.map((stand) => (
              <tr key={stand.standId}>
                <td className="py-2.5 pr-4 font-medium text-ink">{tStands(stand.standCode)}</td>
                <td className="py-2.5 pr-4 text-ink tabular-nums">{stand.capacity}</td>
                <td className="py-2.5 pr-4 text-ink tabular-nums">{stand.entryCount}</td>
                <td className="py-2.5 pr-4 text-ink tabular-nums">{stand.requestedTickets}</td>
                <td className="py-2.5 pr-4 text-ink tabular-nums">{stand.winnerCount}</td>
                <td className="py-2.5 text-ink tabular-nums">{stand.winningTickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function LotteryDetailsSummary({
  lottery,
  locale,
  venueTimezone,
}: {
  lottery: AdminLotteryDetail;
  locale: Locale;
  venueTimezone: string;
}) {
  const t = useTranslations('ballot.admin');
  const tStatuses = useTranslations('ballot.statuses');

  return (
    <div className="space-y-5">
      <dl className="divide-y divide-rule border-y border-rule">
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
          <dt className="text-base text-muted">{t('statusLabel')}</dt>
          <dd className="text-base font-semibold text-ink">
            {lottery.status === 'claim_window'
              ? tStatuses('claim_window', { hours: lottery.claimWindowHours })
              : tStatuses(lottery.status)}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
          <dt className="text-base text-muted">{t('commitmentLabel')}</dt>
          <dd className="font-mono text-base text-ink tabular-nums">
            {shortenHash(lottery.seedCommitment, 16)}
          </dd>
        </div>
        {lottery.drawnAt ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
            <dt className="text-base text-muted">{t('drawnAtLabel')}</dt>
            <dd className="text-base font-medium text-ink tabular-nums">
              {formatBallotDateTime(lottery.drawnAt, locale, venueTimezone)}
            </dd>
          </div>
        ) : null}
      </dl>

      {!lottery.drawnAt ? (
        <p className="rr-prose text-base text-muted">{t('seedNeverShownNote')}</p>
      ) : (
        <div>
          <Link href={`/ballot/${lottery.id}/proof`} className={buttonClasses('quiet')}>
            {t('proofLink')}
          </Link>
        </div>
      )}

      <LotteryEntriesTable lottery={lottery} />
    </div>
  );
}

export function RaceDayBallotPanel({
  day,
  lottery,
  demoBlocked,
  viewerIsDemo,
  defaultClaimHours,
  now,
  locale,
}: RaceDayBallotPanelProps) {
  const t = useTranslations('ballot.admin');
  const { defaultOpens, defaultCloses } = computeDefaultWindow(now, day.firstRaceAt, day.salesCloseMinutes);
  const hasOrders = day.totalOrderCount > 0;
  const canCreate = day.status === 'on_sale' && day.stands.length > 0 && !hasOrders;
  const isActiveLottery =
    lottery !== null &&
    (lottery.status === 'scheduled' || lottery.status === 'open' || lottery.status === 'claim_window');
  const demoCreateBlocked = !lottery && viewerIsDemo;
  const mode = !lottery
    ? canCreate && !demoCreateBlocked ? 'create' : 'blocked_create'
    : lottery.status === 'scheduled' || lottery.status === 'open' ? 'draw' : 'none';

  return (
    <section aria-labelledby="race-day-ballot-heading" className="flex flex-col gap-5 border-t border-rule pt-8">
      <div className="space-y-1">
        <h2 id="race-day-ballot-heading" className="text-[1.4rem] font-semibold text-ink">{t('heading')}</h2>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </div>

      {demoBlocked ? (
        <p className="rr-prose border-l-4 border-finish bg-mist px-4 py-3 text-base text-ink">
          {t('demoRealBallotNotice')}
        </p>
      ) : (
        <>
          <RaceDayBallotActionsShell
            raceDayId={day.id}
            slug={day.slug}
            locale={locale}
            mode={mode}
            defaultClaimHours={defaultClaimHours}
            defaultOpensAtIso={defaultOpens.toISOString()}
            defaultClosesAtIso={defaultCloses.toISOString()}
            lotteryId={lottery?.id}
            closesText={lottery ? formatBallotDateTime(lottery.registrationClosesAt, locale, day.timezone) : undefined}
            isPastClose={lottery ? now.getTime() >= lottery.registrationClosesAt.getTime() : false}
            demoBlocked={lottery ? viewerIsDemo && !lottery.isDemo : false}
            createBlockedContent={
              demoCreateBlocked ? (
                <p className="rr-prose border-l-4 border-finish bg-mist px-4 py-3 text-base text-ink">
                  {t('createDemoBlocked')}
                </p>
              ) : (
                <div className="space-y-2 border-l-4 border-field bg-mist px-4 py-3 text-base text-ink">
                  <p>{t('createPreconditions')}</p>
                  {day.status !== 'on_sale' ? <p className="font-medium">{t('createBlockedStatus')}</p> : null}
                  {day.stands.length === 0 ? <p className="font-medium">{t('createBlockedPrices')}</p> : null}
                  {hasOrders ? <p className="font-medium">{t('createBlockedOrders')}</p> : null}
                </div>
              )
            }
            lotteryDetailsContent={
              lottery ? (
                <LotteryDetailsSummary lottery={lottery} locale={locale} venueTimezone={day.timezone} />
              ) : null
            }
          />
          {isActiveLottery && lottery ? (
            <div className="space-y-3 border-t border-rule pt-5">
              <h3 className="text-[1.2rem] font-semibold text-ink">{t('cancelHeading')}</h3>
              <p className="rr-prose text-base text-muted">{t('cancelWarning')}</p>
              {viewerIsDemo && !lottery.isDemo ? (
                <p className="rr-prose border-l-4 border-finish bg-mist px-4 py-3 text-base text-ink">
                  {t('cancelDemoBlocked')}
                </p>
              ) : (
                <Link
                  href={`/admin/race-days/${day.slug}/cancel`}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-4 text-base font-medium text-finish no-underline hover:bg-finish hover:text-paper"
                >
                  {t('cancelLink')}
                </Link>
              )}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
