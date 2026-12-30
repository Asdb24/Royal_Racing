import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { UserBallotEntrySummary } from '@/modules/ballot';
import { buttonClasses } from '@/ui/button';
import { BallotEntryRow } from './ballot-entry-row';

export interface BallotMyEntriesSectionProps {
  entries: readonly UserBallotEntrySummary[];
  standLabels: Readonly<Record<string, string>>;
  pendingOrderCodeByEntryId: Readonly<Record<number, string>>;
  timezoneByRaceDayId?: Readonly<Record<number, string>>;
  signedIn: boolean;
  now: Date;
  locale: Locale;
}

export function BallotMyEntriesSection({
  entries,
  standLabels,
  pendingOrderCodeByEntryId,
  timezoneByRaceDayId,
  signedIn,
  now,
  locale,
}: BallotMyEntriesSectionProps) {
  const t = useTranslations('ballot.page');
  const signInHref = `/sign-in?next=${encodeURIComponent(localizedPath(locale, '/ballot'))}`;
  const nowIso = now.toISOString();

  return (
    <section aria-labelledby="my-ballot-entries-heading" className="border-t border-rule pt-8">
      <h2 id="my-ballot-entries-heading" className="text-[1.5rem] font-semibold text-ink">
        {t('myEntriesHeading')}
      </h2>

      {!signedIn ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-l-4 border-field bg-mist px-5 py-4">
          <p className="rr-prose text-base text-ink">{t('myEntriesSignInPrompt')}</p>
          <Link href={signInHref} className={buttonClasses('primary')}>
            {t('signInAction')}
          </Link>
        </div>
      ) : entries.length === 0 ? (
        <p className="rr-prose mt-3 text-base text-muted">{t('myEntriesEmpty')}</p>
      ) : (
        <ul className="mt-4 divide-y divide-rule border-y border-rule list-none p-0">
          {entries.map((entry) => (
            <BallotEntryRow
              key={entry.entryId}
              entry={entry}
              standLabel={standLabels[entry.standCode] ?? entry.standCode}
              pendingOrderCode={pendingOrderCodeByEntryId[entry.entryId]}
              venueTimezone={timezoneByRaceDayId?.[entry.raceDayId]}
              nowIso={nowIso}
              locale={locale}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
