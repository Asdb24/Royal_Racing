'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_BALLOT_ACTION_STATE } from '@/app/[locale]/ballot/action-types';
import { withdrawBallotEntryAction } from '@/app/[locale]/ballot/actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import type { UserBallotEntrySummary } from '@/modules/ballot';
import { buttonClasses } from '@/ui/button';
import { FormStatusBanner } from '@/ui/form-error';
import { ProperName } from '@/ui/proper-name';
import { formatBallotDateTime, formatBallotTimeLeft } from './ballot-format';
import { BallotWithdrawForm } from './ballot-withdraw-form';

function entryStatusBadge(status: UserBallotEntrySummary['status']): string {
  if (status === 'won' || status === 'claimed') return 'border-ink bg-ink text-paper';
  if (status === 'expired' || status === 'cancelled') return 'border-finish bg-surface text-finish';
  return 'border-field bg-surface text-ink';
}

export interface BallotEntryRowProps {
  entry: UserBallotEntrySummary;
  standLabel: string;
  pendingOrderCode: string | undefined;
  venueTimezone?: string;
  nowIso: string;
  locale: Locale;
}

export function BallotEntryRow({
  entry,
  standLabel,
  pendingOrderCode,
  venueTimezone,
  nowIso,
  locale,
}: BallotEntryRowProps) {
  const t = useTranslations('ballot.myEntries');
  const tStatuses = useTranslations('ballot.entryStatuses');
  const tPage = useTranslations('ballot.page');
  const [withdrawState, withdrawAction] = useActionState(
    withdrawBallotEntryAction,
    INITIAL_BALLOT_ACTION_STATE,
  );

  const now = new Date(nowIso);
  const closesText = formatBallotDateTime(entry.registrationClosesAt, locale, venueTimezone);
  const claimDeadline = entry.claimExpiresAt
    ? formatBallotDateTime(entry.claimExpiresAt, locale, venueTimezone)
    : closesText;
  const remaining = entry.claimExpiresAt
    ? formatBallotTimeLeft(entry.claimExpiresAt, now, t)
    : null;
  const isExpiredWin =
    entry.status === 'won' &&
    entry.claimExpiresAt !== null &&
    entry.claimExpiresAt.getTime() <= now.getTime();
  const effectiveStatus = isExpiredWin ? 'expired' : entry.status;
  const canWithdraw =
    effectiveStatus === 'submitted' &&
    (entry.lotteryStatus === 'scheduled' || entry.lotteryStatus === 'open') &&
    entry.registrationClosesAt.getTime() > now.getTime();
  const isActionableWin =
    effectiveStatus === 'won' &&
    entry.claimExpiresAt !== null &&
    entry.claimExpiresAt.getTime() > now.getTime();
  const payHref = pendingOrderCode
    ? `/checkout/${pendingOrderCode}`
    : `/race-days/${entry.raceDaySlug}?stand=${entry.standCode}#seat-selection`;
  const statusText =
    effectiveStatus === 'submitted'
      ? t('waitingLabel')
      : effectiveStatus === 'won'
        ? tStatuses('won', { time: claimDeadline })
        : tStatuses(effectiveStatus);

  return (
    <li className="flex flex-col gap-3 py-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[1.2rem] font-semibold text-ink">
            <ProperName nameEn={entry.venueNameEn} nameJa={entry.venueNameJa} locale={locale} />
          </p>
          <p className="mt-0.5 text-base text-muted tabular-nums">
            {formatRaceDate(entry.onDate, locale)} · {standLabel} · {tPage('ticketsCount', { count: entry.quantity })}
          </p>
        </div>
        <span className={`inline-flex items-center rounded-[4px] border px-3 py-1 text-base font-medium ${entryStatusBadge(effectiveStatus)}`}>
          {statusText}
        </span>
      </div>

      <FormStatusBanner
        message={withdrawState.status === 'success' ? withdrawState.message : undefined}
        attemptId={withdrawState.attemptId}
      />

      {effectiveStatus === 'submitted' ? (
        <div className="space-y-3">
          <p className="rr-prose text-base text-muted">{t('waitingNext', { time: closesText })}</p>
          {canWithdraw ? (
            <BallotWithdrawForm
              entryId={entry.entryId}
              slug={entry.raceDaySlug}
              locale={locale}
              closesLabel={closesText}
              state={withdrawState}
              formAction={withdrawAction}
            />
          ) : null}
        </div>
      ) : null}

      {isActionableWin ? (
        <div className="flex flex-wrap items-center justify-between gap-4 border-l-4 border-ink bg-mist px-4 py-3">
          <div className="space-y-1">
            {remaining ? (
              <p className="text-base font-semibold text-ink tabular-nums">
                {t('wonTimeLeft', { remaining })}
              </p>
            ) : null}
            <p className="rr-prose text-base text-muted">
              {pendingOrderCode
                ? t('payNowNext', { time: claimDeadline })
                : t('payNowSelectFirstNext', { time: claimDeadline })}
            </p>
          </div>
          <Link href={payHref} className={buttonClasses('primary')}>
            {t('payNow')}
          </Link>
        </div>
      ) : null}

      {effectiveStatus === 'lost' ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="rr-prose text-base text-muted">{t('lostNext')}</p>
          <Link href={`/ballot/${entry.lotteryId}/proof`} className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
            {tPage('viewProof')}
          </Link>
        </div>
      ) : null}

      {effectiveStatus === 'claimed' ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="rr-prose text-base text-muted">{t('claimedNext')}</p>
          <Link href="/tickets" className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
            {t('viewTickets')}
          </Link>
        </div>
      ) : null}

      {effectiveStatus === 'expired' ? <p className="rr-prose text-base text-muted">{t('expiredNext')}</p> : null}
      {effectiveStatus === 'withdrawn' ? <p className="rr-prose text-base text-muted">{t('withdrawnNext')}</p> : null}
      {effectiveStatus === 'cancelled' ? <p className="rr-prose text-base text-muted">{t('cancelledNext')}</p> : null}
    </li>
  );
}
