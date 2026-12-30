import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import type { PublicLotterySummary } from '@/modules/ballot';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { formatBallotDateTime, shortenHash } from './ballot-format';

export interface BallotListSectionProps {
  active: readonly PublicLotterySummary[];
  past: readonly PublicLotterySummary[];
  timezoneByRaceDayId?: Readonly<Record<number, string>>;
  signedIn: boolean;
  viewerIsDemo: boolean;
  showDemoTags: boolean;
  locale: Locale;
}

function BallotRow({
  ballot,
  venueTimezone,
  signedIn,
  viewerIsDemo,
  showDemoTags,
  locale,
}: {
  ballot: PublicLotterySummary;
  venueTimezone?: string;
  signedIn: boolean;
  viewerIsDemo: boolean;
  showDemoTags: boolean;
  locale: Locale;
}) {
  const tPage = useTranslations('ballot.page');
  const tStatuses = useTranslations('ballot.statuses');
  const tRaceDay = useTranslations('ballot.raceDay');
  const statusText =
    ballot.status === 'claim_window'
      ? tStatuses('claim_window', { hours: ballot.claimWindowHours })
      : tStatuses(ballot.status);
  const demoMismatch = signedIn && ballot.status === 'open' && viewerIsDemo !== ballot.isDemo;
  const deadline =
    ballot.status === 'scheduled'
      ? `${tRaceDay('opensLabel')}: ${formatBallotDateTime(ballot.registrationOpensAt, locale, venueTimezone)}`
      : ballot.status === 'claim_window' && ballot.claimEndsAt
        ? `${tRaceDay('claimEndsLabel')}: ${formatBallotDateTime(ballot.claimEndsAt, locale, venueTimezone)}`
        : `${tRaceDay('closesLabel')}: ${formatBallotDateTime(ballot.registrationClosesAt, locale, venueTimezone)}`;

  return (
    <li className="flex flex-col gap-3 py-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[1.25rem] font-semibold text-ink">
            <ProperName nameEn={ballot.venueNameEn} nameJa={ballot.venueNameJa} locale={locale} />
          </h3>
          <p className="mt-0.5 text-base text-muted tabular-nums">
            {formatRaceDate(ballot.onDate, locale)} · {deadline}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showDemoTags ? (
            <span className="inline-flex items-center rounded-[4px] border border-field bg-mist px-2.5 py-0.5 text-base font-medium text-ink">
              {ballot.isDemo ? tPage('demoBallotTag') : tPage('realBallotTag')}
            </span>
          ) : null}
          <span className="inline-flex items-center rounded-[4px] border border-ink bg-surface px-2.5 py-0.5 text-base font-medium text-ink">
            {statusText}
          </span>
        </div>
      </div>

      <p className="font-mono text-base text-muted tabular-nums">
        {tRaceDay('commitmentHeading')}: {shortenHash(ballot.seedCommitment, 12)}
      </p>

      {demoMismatch ? (
        <p className="rr-prose border-l-4 border-finish bg-mist px-4 py-2 text-base text-ink">
          {tPage('demoMismatchNotice')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`/race-days/${ballot.raceDaySlug}`}
          className={buttonClasses(ballot.status === 'open' && !demoMismatch ? 'primary' : 'quiet')}
        >
          {tPage('viewRaceDay')}
        </Link>
        {ballot.hasProof ? (
          <Link
            href={`/ballot/${ballot.id}/proof`}
            className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
          >
            {tPage('viewProof')}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export function BallotListSection({
  active,
  past,
  timezoneByRaceDayId,
  signedIn,
  viewerIsDemo,
  showDemoTags,
  locale,
}: BallotListSectionProps) {
  const t = useTranslations('ballot.page');

  return (
    <div className="space-y-10">
      <Reveal variant="rise" as="section" aria-labelledby="active-ballots-heading" className="border-t border-rule pt-8">
        <h2 id="active-ballots-heading" className="text-[1.5rem] font-semibold text-ink">
          {t('activeHeading')}
        </h2>
        {active.length === 0 ? (
          <div className="mt-4 space-y-4">
            <p className="rr-prose text-base text-muted">{t('activeEmpty')}</p>
            <Link href="/season" className={buttonClasses('quiet')}>
              {t('browseSeason')}
            </Link>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-rule border-y border-rule list-none p-0">
            {active.map((ballot) => (
              <BallotRow
                key={ballot.id}
                ballot={ballot}
                venueTimezone={timezoneByRaceDayId?.[ballot.raceDayId]}
                signedIn={signedIn}
                viewerIsDemo={viewerIsDemo}
                showDemoTags={showDemoTags}
                locale={locale}
              />
            ))}
          </ul>
        )}
      </Reveal>

      {past.length > 0 ? (
        <section aria-labelledby="past-ballots-heading" className="border-t border-rule pt-8">
          <h2 id="past-ballots-heading" className="text-[1.5rem] font-semibold text-ink">
            {t('pastHeading')}
          </h2>
          <details className="mt-3">
            <summary className="inline-flex min-h-[44px] cursor-pointer items-center text-base font-medium text-ink underline hover:text-turf">
              {t('pastSummary', { count: past.length })}
            </summary>
            <ul className="mt-4 divide-y divide-rule border-y border-rule list-none p-0">
              {past.map((ballot) => (
                <BallotRow
                  key={ballot.id}
                  ballot={ballot}
                  venueTimezone={timezoneByRaceDayId?.[ballot.raceDayId]}
                  signedIn={signedIn}
                  viewerIsDemo={viewerIsDemo}
                  showDemoTags={showDemoTags}
                  locale={locale}
                />
              ))}
            </ul>
          </details>
        </section>
      ) : null}
    </div>
  );
}
