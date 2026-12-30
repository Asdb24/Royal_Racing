import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import type { PublicLotterySummary } from '@/modules/ballot';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { BallotCommitmentDisclosure } from './ballot-commitment-disclosure';
import type { BallotStandOption } from './ballot-entry-form';
import { formatBallotDateTime } from './ballot-format';
import { BallotOpenActionClient } from './ballot-open-action-client';

export interface RaceDayBallotPanelProps {
  ballot: PublicLotterySummary;
  slug: string;
  locale: Locale;
  stands: readonly BallotStandOption[];
  maxTickets: number;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo: boolean;
  venueTimezone?: string;
}

function BallotFactsList({
  ballot,
  locale,
  stands,
  totalTickets,
  venueTimezone,
}: {
  ballot: PublicLotterySummary;
  locale: Locale;
  stands: readonly BallotStandOption[];
  totalTickets: number;
  venueTimezone?: string;
}) {
  const t = useTranslations('ballot.raceDay');
  const opensText = formatBallotDateTime(ballot.registrationOpensAt, locale, venueTimezone);
  const closesText = formatBallotDateTime(ballot.registrationClosesAt, locale, venueTimezone);

  return (
    <div className="space-y-5">
      <dl className="divide-y divide-rule border-y border-rule">
        {ballot.status === 'scheduled' ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
            <dt className="text-base text-muted">{t('opensLabel')}</dt>
            <dd className="text-base font-semibold text-ink tabular-nums">{opensText}</dd>
          </div>
        ) : null}
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
          <dt className="text-base text-muted">{t('closesLabel')}</dt>
          <dd className="text-base font-semibold text-ink tabular-nums">{closesText}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
          <dt className="text-base text-muted">{t('resultsLabel')}</dt>
          <dd className="text-base font-medium text-ink tabular-nums">
            {t('resultsAfterClose', { time: closesText })}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
          <dt className="text-base text-muted">{t('claimWindowLabel')}</dt>
          <dd className="text-base font-semibold text-ink tabular-nums">
            {t('claimHoursValue', { hours: ballot.claimWindowHours })}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
          <dt className="text-base text-muted">{t('ticketsAvailableLabel')}</dt>
          <dd className="text-base font-semibold text-ink tabular-nums">
            {t('standTicketsCount', { count: totalTickets })}
          </dd>
        </div>
      </dl>

      {stands.length > 0 ? (
        <div>
          <h3 className="text-[1.15rem] font-semibold text-ink">{t('standBreakdownHeading')}</h3>
          <ul className="mt-2 divide-y divide-rule border-y border-rule list-none p-0">
            {stands.map((stand) => (
              <li
                key={stand.standId}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-base"
              >
                <span className="font-medium text-ink">{stand.label}</span>
                <span className="text-muted tabular-nums">
                  {formatMoney(stand.priceMinor, stand.currency, locale)} · {t('standTicketsCount', { count: stand.capacity })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function BallotActionArea({
  ballot,
  slug,
  locale,
  stands,
  maxTickets,
  viewerState,
  viewerIsDemo,
  venueTimezone,
}: RaceDayBallotPanelProps) {
  const t = useTranslations('ballot.raceDay');
  const tProof = useTranslations('ballot.proof');
  const tPage = useTranslations('ballot.page');
  const closesText = formatBallotDateTime(ballot.registrationClosesAt, locale, venueTimezone);
  const opensText = formatBallotDateTime(ballot.registrationOpensAt, locale, venueTimezone);
  const signInHref = `/sign-in?next=${encodeURIComponent(localizedPath(locale, `/race-days/${slug}`))}`;

  if (ballot.status === 'claim_window') {
    const claimEnd = ballot.claimEndsAt
      ? formatBallotDateTime(ballot.claimEndsAt, locale, venueTimezone)
      : closesText;
    return (
      <div className="space-y-4 border-t-2 border-ink pt-6">
        <h3 className="text-[1.35rem] font-semibold text-ink">{t('claimWindowOtherHeading')}</h3>
        <p className="rr-prose text-base text-muted">{t('claimWindowOtherBody', { time: claimEnd })}</p>
        {ballot.hasProof ? (
          <div>
            <Link href={`/ballot/${ballot.id}/proof`} className={buttonClasses('primary')}>
              {tPage('viewProof')}
            </Link>
          </div>
        ) : null}
      </div>
    );
  }

  if (ballot.status === 'scheduled') {
    return (
      <p className="rr-prose border-t border-rule pt-5 text-base font-medium text-ink">
        {t('scheduledNotice', { time: opensText })}
      </p>
    );
  }

  if (ballot.status === 'open' && viewerState === 'verified' && viewerIsDemo === ballot.isDemo) {
    const matched = ballot.viewerEntry
      ? stands.find((s) => s.standId === ballot.viewerEntry?.standId)
      : undefined;
    const enteredEntry =
      ballot.viewerEntry && ballot.viewerEntry.status === 'submitted'
        ? {
            id: ballot.viewerEntry.id,
            standLabel: matched?.label ?? ballot.viewerEntry.standCode,
            quantity: ballot.viewerEntry.quantity,
          }
        : null;
    return (
      <BallotOpenActionClient
        lotteryId={ballot.id}
        slug={slug}
        locale={locale}
        stands={stands}
        maxTickets={maxTickets}
        claimWindowHours={ballot.claimWindowHours}
        closesText={closesText}
        enteredEntry={enteredEntry}
      />
    );
  }

  if (ballot.viewerEntry && ballot.viewerEntry.status === 'submitted') {
    const matched = stands.find((s) => s.standId === ballot.viewerEntry?.standId);
    const standLabel = matched?.label ?? ballot.viewerEntry.standCode;
    return (
      <div className="space-y-4 border-t-2 border-ink pt-6">
        <h3 className="text-[1.35rem] font-semibold text-ink">{t('enteredHeading')}</h3>
        <p className="text-base font-medium text-ink">
          {t('enteredSummary', { stand: standLabel, quantity: ballot.viewerEntry.quantity })}
        </p>
        <p className="rr-prose text-base text-muted">{t('enteredNextStep', { time: closesText })}</p>
      </div>
    );
  }

  if (viewerState === 'guest') {
    return (
      <div className="space-y-4 border-t-2 border-ink pt-6">
        <p className="rr-prose text-base text-ink">{t('guestNotice')}</p>
        <Link href={signInHref} className={buttonClasses('primary')}>
          {t('guestSignIn')}
        </Link>
      </div>
    );
  }

  if (viewerState === 'unverified') {
    return (
      <div className="space-y-4 border-t-2 border-ink pt-6">
        <p className="rr-prose text-base text-ink">{t('unverifiedNotice')}</p>
        <Link href="/verify" className={buttonClasses('primary')}>
          {t('verifyAction')}
        </Link>
      </div>
    );
  }

  if (viewerIsDemo !== ballot.isDemo) {
    return (
      <div className="space-y-3 border-l-4 border-finish bg-mist px-4 py-4">
        <p className="rr-prose text-base font-medium text-ink">
          {viewerIsDemo ? t('demoMismatchForDemoUser') : t('demoMismatchForRealUser')}
        </p>
        <Link href="/season" className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
          {tPage('browseSeason')}
        </Link>
      </div>
    );
  }

  return <p className="text-base text-muted">{tProof('claimClosedAtDraw')}</p>;
}

export function RaceDayBallotPanel(props: RaceDayBallotPanelProps) {
  const t = useTranslations('ballot.raceDay');
  const tProof = useTranslations('ballot.proof');
  const totalTickets = props.stands.reduce((sum, s) => sum + s.capacity, 0);

  return (
    <Reveal variant="rise" className="mt-6 max-w-[780px] space-y-6">
      <p className="rr-prose text-base text-ink">{t('twoSentenceWhat')}</p>

      <BallotFactsList
        ballot={props.ballot}
        locale={props.locale}
        stands={props.stands}
        totalTickets={totalTickets}
        venueTimezone={props.venueTimezone}
      />

      <BallotActionArea {...props} />

      <BallotCommitmentDisclosure
        heading={t('commitmentHeading')}
        note={t('commitmentNote')}
        toggleLabel={t('commitmentToggle')}
        copyLabel={tProof('copyAction')}
        copiedLabel={tProof('copied')}
        commitment={props.ballot.seedCommitment}
      />
    </Reveal>
  );
}
