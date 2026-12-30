'use client';

import { useActionState, useCallback, useState } from 'react';
import {
  claimWaitlistStateAction,
  leaveWaitlistStateAction,
} from '@/app/[locale]/race-days/[slug]/waitlist-state-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { ProperName } from '@/ui/proper-name';
import { formatWaitlistSeats } from './format-waitlist';
import { formatLabel, getWaitlistLabels } from './labels';
import { PendingSubmitButton } from './pending-submit-button';
import { INITIAL_WAITLIST_FORM_STATE, type WaitlistEntryDetail, type WaitlistFormActionState } from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';
import { WaitlistCountdown } from './waitlist-countdown';
import { DeclineOfferForm, OfferRecoveryLink } from './waitlist-offer-parts';

export interface WaitlistOfferCardProps {
  entry: WaitlistEntryDetail;
  serverTimeIso: string;
  locale: Locale;
  viewerIsDemo?: boolean;
  showContextHeader?: boolean;
  leaveAction?: (formData: FormData) => void;
  leaveState?: WaitlistFormActionState;
}

function OfferDetails({
  entry,
  locale,
  labels,
}: {
  entry: WaitlistEntryDetail;
  locale: Locale;
  labels: ReturnType<typeof getWaitlistLabels>;
}) {
  const seatsText = formatWaitlistSeats(entry, labels);
  const eachPrice = entry.offeredPriceMinor !== null ? formatMoney(entry.offeredPriceMinor, entry.currency, locale) : '';
  const totalPrice = entry.offeredPriceMinor !== null ? formatMoney(entry.offeredPriceMinor * entry.quantity, entry.currency, locale) : '';
  return (
    <dl className="divide-y divide-rule border-y border-rule">
      <div className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
        <dt className="text-base text-muted">{labels.offer.seatsLabel}</dt>
        <dd className="text-base font-semibold text-ink">{seatsText}</dd>
      </div>
      {entry.offeredPriceMinor !== null ? (
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
          <dt className="text-base text-muted">{labels.offer.priceLabel}</dt>
          <dd className="text-base font-semibold text-ink tabular-nums">
            {formatLabel(labels.offer.pricePerSeatAndTotal, { each: eachPrice, total: totalPrice })}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

export function WaitlistOfferCard({
  entry,
  serverTimeIso,
  locale,
  viewerIsDemo = false,
  showContextHeader = false,
  leaveAction,
  leaveState,
}: WaitlistOfferCardProps) {
  const labels = getWaitlistLabels(locale);
  const [claimState, claimAction] = useActionState(claimWaitlistStateAction, INITIAL_WAITLIST_FORM_STATE);
  const [localLeaveState, localLeaveAction] = useActionState(leaveWaitlistStateAction, INITIAL_WAITLIST_FORM_STATE);
  const lifted = leaveAction !== undefined;
  const activeLeaveState = leaveState ?? localLeaveState;
  const activeLeaveAction = leaveAction ?? localLeaveAction;
  const summaryRef = useWaitlistFormFocus(claimState);

  const initiallyExpired =
    !entry.offerExpiresAtIso || Date.parse(entry.offerExpiresAtIso) <= Date.parse(serverTimeIso);
  const expiryKey = `${entry.id}:${entry.offerExpiresAtIso ?? ''}:${initiallyExpired ? '1' : '0'}`;
  const [expiredOverride, setExpiredOverride] = useState<{ key: string; value: boolean } | null>(null);
  const expired = expiredOverride?.key === expiryKey ? expiredOverride.value : initiallyExpired;
  const handleExpiredChange = useCallback(
    (next: boolean) => setExpiredOverride({ key: expiryKey, value: next }),
    [expiryKey],
  );
  const declined = activeLeaveState.status === 'success' && activeLeaveState.leftEntryId === entry.id;
  const unavailableReason = declined
    ? null
    : entry.raceDayStatus === 'cancelled'
      ? labels.resolved.raceDayCancelled
      : entry.salesClosed
        ? labels.resolved.salesClosed
        : expired
          ? labels.resolved.expired
          : null;
  const expiredAnnouncement =
    !declined && !initiallyExpired && expired && entry.raceDayStatus !== 'cancelled' && !entry.salesClosed
      ? labels.offer.announceExpired
      : '';

  return (
    <article
      data-testid="waitlist-offer-card"
      className="space-y-4 border-t-2 border-ink bg-surface p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          {showContextHeader ? (
            <>
              <p className="text-[1.2rem] font-semibold text-ink">
                <ProperName nameEn={entry.venueNameEn} nameJa={entry.venueNameJa} locale={locale} />
              </p>
              <p className="mt-0.5 text-base text-muted tabular-nums">
                {formatRaceDate(entry.onDate, locale)} · {entry.standName}
              </p>
            </>
          ) : (
            <h3 className="text-[1.25rem] font-semibold text-ink">{labels.offer.heading}</h3>
          )}
        </div>
        <span className="inline-flex items-center rounded-[4px] border border-ink bg-ink px-3 py-1 text-[max(16px,0.9rem)] font-medium text-paper">
          {declined ? labels.status.cancelled : unavailableReason ? labels.status.expired : labels.badgeOffered}
        </span>
      </div>

      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {expiredAnnouncement}
      </div>
      {lifted ? null : (
        <FormStatusBanner
          message={declined ? activeLeaveState.message : undefined}
          attemptId={activeLeaveState.attemptId}
        />
      )}

      <OfferDetails entry={entry} locale={locale} labels={labels} />

      {entry.includesWheelchairSeats ? (
        <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.wheelchairNote}</p>
      ) : null}

      {entry.offerExpiresAtIso && !unavailableReason && !declined ? (
        <WaitlistCountdown
          expiresAtIso={entry.offerExpiresAtIso}
          serverTimeIso={serverTimeIso}
          venueTimezone={entry.venueTimezone}
          locale={locale}
          onExpiredChange={handleExpiredChange}
        />
      ) : null}

      {declined ? (
        <Link
          href={`/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`}
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {labels.resolved.backToRaceDay}
        </Link>
      ) : unavailableReason ? (
        <div className="space-y-3 border-l-4 border-finish bg-surface px-4 py-3">
          <p className="rr-prose text-base font-medium text-finish">{unavailableReason}</p>
          <Link
            href={entry.raceDayStatus === 'cancelled' || entry.salesClosed ? '/season' : `/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`}
            className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
          >
            {entry.raceDayStatus === 'cancelled' || entry.salesClosed
              ? labels.resolved.browseSeason
              : labels.resolved.backToRaceDay}
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <FormErrorSummary
            title={labels.errorSummaryTitle}
            errors={claimState.errors}
            summaryRef={summaryRef}
          />
          {claimState.status === 'error' ? (
            <OfferRecoveryLink errorCode={claimState.errorCode} entry={entry} labels={labels} />
          ) : null}
          <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.offer.beforeClaimNote}</p>
          <form action={claimAction} noValidate className="space-y-3">
            <KeepEarlyInput />
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="slug" value={entry.raceDaySlug} />
            <input type="hidden" name="entryId" value={String(entry.id)} />
            <PendingSubmitButton label={labels.claimButton} pendingLabel={labels.working} />
          </form>
          {viewerIsDemo ? (
            <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.demoNote}</p>
          ) : null}
          <DeclineOfferForm
            entry={entry}
            locale={locale}
            labels={labels}
            leaveState={activeLeaveState}
            leaveAction={activeLeaveAction}
            suppressErrorSummary={lifted}
          />
        </div>
      )}
    </article>
  );
}
