'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_BALLOT_ACTION_STATE } from '@/app/[locale]/ballot/action-types';
import { submitBallotEntryAction, withdrawBallotEntryAction } from '@/app/[locale]/ballot/actions';
import type { Locale } from '@/i18n/routing';
import { FormStatusBanner } from '@/ui/form-error';
import { BallotEntryForm, type BallotStandOption } from './ballot-entry-form';
import { BallotWithdrawForm } from './ballot-withdraw-form';

export interface BallotOpenActionClientProps {
  lotteryId: number;
  slug: string;
  locale: Locale;
  stands: readonly BallotStandOption[];
  maxTickets: number;
  claimWindowHours: number;
  closesText: string;
  enteredEntry: {
    id: number;
    standLabel: string;
    quantity: number;
  } | null;
}

export function BallotOpenActionClient({
  lotteryId,
  slug,
  locale,
  stands,
  maxTickets,
  claimWindowHours,
  closesText,
  enteredEntry,
}: BallotOpenActionClientProps) {
  const t = useTranslations('ballot.raceDay');
  const [submitState, submitAction] = useActionState(
    submitBallotEntryAction,
    INITIAL_BALLOT_ACTION_STATE,
  );
  const [withdrawState, withdrawAction] = useActionState(
    withdrawBallotEntryAction,
    INITIAL_BALLOT_ACTION_STATE,
  );

  const successMessage =
    enteredEntry && submitState.status === 'success' && submitState.attemptId > 0
      ? submitState.message
      : !enteredEntry && withdrawState.status === 'success' && withdrawState.attemptId > 0
        ? withdrawState.message
        : undefined;
  const successAttemptId =
    enteredEntry && submitState.status === 'success' && submitState.attemptId > 0
      ? submitState.attemptId
      : withdrawState.attemptId + 10_000;

  return (
    <div className="space-y-4">
      <FormStatusBanner message={successMessage} attemptId={successAttemptId} />

      {enteredEntry ? (
        <div className="space-y-4 border-t-2 border-ink pt-6">
          <h3 className="text-[1.35rem] font-semibold text-ink">{t('enteredHeading')}</h3>
          <p className="text-base font-medium text-ink">
            {t('enteredSummary', { stand: enteredEntry.standLabel, quantity: enteredEntry.quantity })}
          </p>
          <p className="rr-prose text-base text-muted">{t('enteredNextStep', { time: closesText })}</p>
          <BallotWithdrawForm
            entryId={enteredEntry.id}
            slug={slug}
            locale={locale}
            closesLabel={closesText}
            state={withdrawState}
            formAction={withdrawAction}
          />
        </div>
      ) : (
        <BallotEntryForm
          lotteryId={lotteryId}
          slug={slug}
          locale={locale}
          stands={stands}
          maxTickets={maxTickets}
          claimWindowHours={claimWindowHours}
          state={submitState}
          formAction={submitAction}
        />
      )}
    </div>
  );
}
