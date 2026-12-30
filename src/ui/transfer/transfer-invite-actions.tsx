'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  acceptTransferAction,
  declineTransferAction,
} from '@/app/[locale]/tickets/transfer-invite-actions';
import { INITIAL_TRANSFER_FORM_STATE } from '@/app/[locale]/tickets/transfer-action-types';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import styles from './transfer.module.css';
import { useTransferFormFocus } from './use-transfer-form-focus';

export function selectInviteErrors<T>(
  acceptErrors: readonly T[],
  declineErrors: readonly T[],
  lastAttemptSource: 'accept' | 'decline' | null,
): { accept: readonly T[]; decline: readonly T[] } {
  return {
    accept: lastAttemptSource === 'decline' ? [] : acceptErrors,
    decline: lastAttemptSource === 'accept' ? [] : declineErrors,
  };
}

export interface TransferInviteActionsProps {
  token: string;
  locale: Locale;
  canAccept: boolean;
  viewerIsDemo: boolean;
}

export function TransferInviteActions({
  token,
  locale,
  canAccept,
  viewerIsDemo,
}: TransferInviteActionsProps) {
  const t = useTranslations('transfer');
  const [acceptState, acceptAction, isAccepting] = useActionState(
    acceptTransferAction,
    INITIAL_TRANSFER_FORM_STATE,
  );
  const [declineState, declineAction, isDeclining] = useActionState(
    declineTransferAction,
    INITIAL_TRANSFER_FORM_STATE,
  );
  const [lastAttemptSource, setLastAttemptSource] = useState<'accept' | 'decline' | null>(null);
  const acceptSummaryRef = useTransferFormFocus(acceptState);
  const declineSummaryRef = useTransferFormFocus(declineState);

  const isDeclined = declineState.status === 'success' && declineState.resultKind === 'declined';
  const busy = isAccepting || isDeclining;
  const visibleErrors = busy
    ? { accept: [], decline: [] }
    : selectInviteErrors(acceptState.errors, declineState.errors, lastAttemptSource);

  return (
    <div
      className={
        isDeclined
          ? `${styles.statusPanel} space-y-4 border-t border-rule pt-6`
          : 'space-y-5 border-t border-rule pt-6'
      }
    >
      <FormStatusBanner
        message={isDeclined ? (declineState.message ?? t('successDeclined')) : undefined}
        attemptId={declineState.attemptId}
      />

      {isDeclined ? (
        <Link href="/tickets" className={buttonClasses('primary')}>
          {t('invite.viewMyTickets')}
        </Link>
      ) : (
        <>
          <FormErrorSummary
            title={t('errorSummaryTitle')}
            errors={visibleErrors.accept}
            summaryRef={acceptSummaryRef}
          />
          <FormErrorSummary
            title={t('errorSummaryTitle')}
            errors={visibleErrors.decline}
            summaryRef={declineSummaryRef}
          />

          {canAccept ? (
            <p className="max-w-[60ch] text-base leading-relaxed text-ink">
              {t('invite.acceptConsequence')}
            </p>
          ) : null}

          {viewerIsDemo && canAccept ? (
            <p className="rounded-[6px] border-l-4 border-field bg-mist px-4 py-3 text-base text-ink">
              {t('invite.inviteDemoNote')}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-3">
            {canAccept ? (
              <form
                action={acceptAction}
                noValidate
                onSubmit={guardFormSubmit(busy, () => setLastAttemptSource('accept'))}
              >
                <KeepEarlyInput />
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="token" value={token} />
                <SubmitButton
                  variant="primary"
                  pending={busy}
                  aria-busy={isAccepting && lastAttemptSource !== 'decline' ? true : undefined}
                  pendingLabel={
                    isAccepting && lastAttemptSource !== 'decline' ? t('invite.accepting') : undefined
                  }
                >
                  {t('accept')}
                </SubmitButton>
              </form>
            ) : null}

            <form
              action={declineAction}
              noValidate
              onSubmit={guardFormSubmit(busy, () => setLastAttemptSource('decline'))}
            >
              <KeepEarlyInput />
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="token" value={token} />
              <SubmitButton
                variant="quiet"
                pending={busy}
                aria-busy={isDeclining && lastAttemptSource !== 'accept' ? true : undefined}
                pendingLabel={
                  isDeclining && lastAttemptSource !== 'accept' ? t('invite.declining') : undefined
                }
              >
                {t('decline')}
              </SubmitButton>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
