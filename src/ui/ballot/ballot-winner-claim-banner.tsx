import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatBallotDateTime, formatBallotTimeLeft } from './ballot-format';

export interface BallotWinnerClaimBannerProps {
  standName: string;
  quantity: number;
  claimExpiresAt: Date;
  now: Date;
  locale: Locale;
  venueTimezone?: string;
}

export function BallotWinnerClaimBanner({
  standName,
  quantity,
  claimExpiresAt,
  now,
  locale,
  venueTimezone,
}: BallotWinnerClaimBannerProps) {
  const t = useTranslations('ballot.raceDay');
  const tEntries = useTranslations('ballot.myEntries');
  const deadline = formatBallotDateTime(claimExpiresAt, locale, venueTimezone);
  const remaining = formatBallotTimeLeft(claimExpiresAt, now, tEntries);

  return (
    <div
      role="region"
      aria-labelledby="ballot-winner-heading"
      className="mt-4 border-l-4 border-ink bg-mist px-5 py-4"
    >
      <h3 id="ballot-winner-heading" className="text-[1.25rem] font-semibold text-ink">
        {t('winnerBannerHeading')}
      </h3>
      <p className="rr-prose mt-1.5 text-base text-ink">
        {t('winnerBannerBody', { quantity, stand: standName, time: deadline })}
      </p>
      {remaining ? (
        <p className="mt-2 text-base font-semibold text-ink tabular-nums">
          {t('winnerTimeLeft', { remaining })}
        </p>
      ) : null}
      <p className="rr-prose mt-1 text-base text-muted">{t('winnerNextStep')}</p>
    </div>
  );
}
