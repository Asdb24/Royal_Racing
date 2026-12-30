'use client';

import { useActionState } from 'react';
import { createLotteryAction, drawLotteryAction } from '@/app/[locale]/admin/_actions/ballot-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { Locale } from '@/i18n/routing';
import { FormStatusBanner } from '@/ui/form-error';
import { CreateBallotForm } from './create-ballot-form';
import { DrawBallotControl } from './draw-ballot-control';

export interface RaceDayBallotActionsShellProps {
  raceDayId: number;
  slug: string;
  locale: Locale;
  mode: 'create' | 'blocked_create' | 'draw' | 'none';
  defaultClaimHours: number;
  defaultOpensAtIso: string;
  defaultClosesAtIso: string;
  lotteryId?: number;
  closesText?: string;
  isPastClose?: boolean;
  demoBlocked?: boolean;
  createBlockedContent?: React.ReactNode;
  lotteryDetailsContent?: React.ReactNode;
}

export function RaceDayBallotActionsShell({
  raceDayId,
  slug,
  locale,
  mode,
  defaultClaimHours,
  defaultOpensAtIso,
  defaultClosesAtIso,
  lotteryId,
  closesText,
  isPastClose = false,
  demoBlocked = false,
  createBlockedContent,
  lotteryDetailsContent,
}: RaceDayBallotActionsShellProps) {
  const [createState, createAction] = useActionState(
    createLotteryAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const [drawState, drawAction] = useActionState(
    drawLotteryAction,
    INITIAL_ADMIN_ACTION_STATE,
  );

  const successMessage =
    drawState.status === 'success' && drawState.attemptId > 0
      ? drawState.message
      : createState.status === 'success' && createState.attemptId > 0
        ? createState.message
        : undefined;
  const successAttemptId =
    drawState.status === 'success' && drawState.attemptId > 0
      ? drawState.attemptId + 10_000
      : createState.attemptId;

  return (
    <div className="space-y-5">
      <FormStatusBanner message={successMessage} attemptId={successAttemptId} />

      {mode === 'create' ? (
        <CreateBallotForm
          raceDayId={raceDayId}
          slug={slug}
          locale={locale}
          defaultClaimHours={defaultClaimHours}
          defaultOpensAtIso={defaultOpensAtIso}
          defaultClosesAtIso={defaultClosesAtIso}
          state={createState}
          formAction={createAction}
        />
      ) : null}

      {mode === 'blocked_create' ? createBlockedContent : null}

      {lotteryDetailsContent}

      {mode === 'draw' && lotteryId !== undefined && closesText !== undefined ? (
        <DrawBallotControl
          lotteryId={lotteryId}
          slug={slug}
          locale={locale}
          closesText={closesText}
          isPastClose={isPastClose}
          demoBlocked={demoBlocked}
          state={drawState}
          formAction={drawAction}
        />
      ) : null}
    </div>
  );
}
