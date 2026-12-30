'use client';

import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { FormErrorSummary } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import type { getWaitlistLabels } from './labels';
import { PendingSubmitButton } from './pending-submit-button';
import type { WaitlistEntryDetail, WaitlistFormActionState } from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';

export function DeclineOfferForm({
  entry,
  locale,
  labels,
  leaveState,
  leaveAction,
  suppressErrorSummary = false,
}: {
  entry: WaitlistEntryDetail;
  locale: Locale;
  labels: ReturnType<typeof getWaitlistLabels>;
  leaveState: WaitlistFormActionState;
  leaveAction: (formData: FormData) => void;
  suppressErrorSummary?: boolean;
}) {
  const leaveSummaryRef = useWaitlistFormFocus(leaveState);
  return (
    <details className="border-t border-rule pt-3">
      <summary className="inline-flex min-h-[44px] cursor-pointer items-center text-base font-medium text-ink underline hover:text-turf">
        {labels.offer.declineSummary}
      </summary>
      <form action={leaveAction} noValidate className="mt-3 space-y-3 border-l-4 border-field bg-surface px-4 py-3">
        <KeepEarlyInput />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="slug" value={entry.raceDaySlug} />
        <input type="hidden" name="entryId" value={String(entry.id)} />
        <input type="hidden" name="requireConfirm" value="1" />
        <input type="hidden" name="confirmLeave" value="1" />
        {suppressErrorSummary ? null : (
          <FormErrorSummary
            title={labels.errorSummaryTitle}
            errors={leaveState.errors}
            summaryRef={leaveSummaryRef}
          />
        )}
        <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.offer.declineWarning}</p>
        <PendingSubmitButton
          label={labels.offer.declineConfirm}
          pendingLabel={labels.working}
          variant="quiet"
        />
      </form>
    </details>
  );
}

export function OfferRecoveryLink({
  errorCode,
  entry,
  labels,
}: {
  errorCode: string | undefined;
  entry: WaitlistEntryDetail;
  labels: ReturnType<typeof getWaitlistLabels>;
}) {
  if (!errorCode) return null;
  if (errorCode === 'LIMIT_EXCEEDED') {
    return (
      <Link href="/tickets" className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
        {labels.resolved.viewTickets}
      </Link>
    );
  }
  if (errorCode === 'SALES_CLOSED') {
    return (
      <Link href="/season" className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
        {labels.resolved.browseSeason}
      </Link>
    );
  }
  if (errorCode === 'EMAIL_NOT_VERIFIED') {
    return (
      <Link href="/verify" className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf">
        {labels.verifyAction}
      </Link>
    );
  }
  return (
    <Link
      href={`/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`}
      className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
    >
      {labels.resolved.backToRaceDay}
    </Link>
  );
}
