'use client';

import { useActionState } from 'react';
import { leaveWaitlistStateAction } from '@/app/[locale]/race-days/[slug]/waitlist-state-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { ProperName } from '@/ui/proper-name';
import { formatLabel, getWaitlistLabels } from './labels';
import { PendingSubmitButton } from './pending-submit-button';
import {
  INITIAL_WAITLIST_FORM_STATE,
  type WaitlistEntryDetail,
  type WaitlistFormActionState,
} from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';

export interface WaitlistEntryRowProps {
  entry: WaitlistEntryDetail;
  waitlistOfferMinutes: number;
  locale: Locale;
  viewerIsDemo?: boolean;
  leaveAction?: (formData: FormData) => void;
  leaveState?: WaitlistFormActionState;
}

function resolveCopyAndLink(
  entry: WaitlistEntryDetail,
  labels: ReturnType<typeof getWaitlistLabels>,
): { body: string; href: string; linkLabel: string } {
  if (entry.status === 'claimed') {
    return {
      body: labels.resolved.claimed,
      href: entry.orderCode ? `/orders/${entry.orderCode}` : '/tickets',
      linkLabel: entry.orderCode ? labels.viewOrder : labels.resolved.viewTickets,
    };
  }
  if (entry.status === 'skipped_limit') {
    return {
      body: labels.resolved.skippedLimit,
      href: '/tickets',
      linkLabel: labels.resolved.viewTickets,
    };
  }
  if (entry.status === 'expired') {
    const closed = entry.raceDayStatus === 'cancelled' || entry.salesClosed;
    return {
      body: entry.raceDayStatus === 'cancelled'
        ? labels.resolved.raceDayCancelled
        : entry.salesClosed
          ? labels.resolved.salesClosed
          : labels.resolved.expired,
      href: closed ? '/season' : `/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`,
      linkLabel: closed ? labels.resolved.browseSeason : labels.resolved.backToRaceDay,
    };
  }
  if (entry.status === 'offered') {
    const cancelled = entry.raceDayStatus === 'cancelled';
    return {
      body: cancelled ? labels.resolved.raceDayCancelled : entry.salesClosed ? labels.resolved.salesClosed : labels.resolved.expired,
      href: cancelled || entry.salesClosed ? '/season' : `/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`,
      linkLabel: cancelled || entry.salesClosed ? labels.resolved.browseSeason : labels.resolved.backToRaceDay,
    };
  }
  const cancelledDay = entry.raceDayStatus === 'cancelled';
  return {
    body: cancelledDay
      ? labels.resolved.raceDayCancelled
      : entry.salesClosed
        ? labels.resolved.salesClosed
        : labels.resolved.cancelled,
    href: cancelledDay || entry.salesClosed ? '/season' : `/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`,
    linkLabel: cancelledDay || entry.salesClosed ? labels.resolved.browseSeason : labels.resolved.backToRaceDay,
  };
}

function statusBadgeClasses(status: WaitlistEntryDetail['status']): string {
  if (status === 'claimed') return 'border-ink bg-ink text-paper';
  if (status === 'waiting') return 'border-field bg-mist text-ink';
  return 'border-field bg-surface text-ink';
}

export function WaitlistEntryRow({
  entry,
  waitlistOfferMinutes,
  locale,
  viewerIsDemo = false,
  leaveAction,
  leaveState,
}: WaitlistEntryRowProps) {
  const labels = getWaitlistLabels(locale);
  const [localLeaveState, localLeaveAction] = useActionState(
    leaveWaitlistStateAction,
    INITIAL_WAITLIST_FORM_STATE,
  );
  const lifted = leaveAction !== undefined;
  const activeLeaveState = leaveState ?? localLeaveState;
  const activeLeaveAction = leaveAction ?? localLeaveAction;
  const summaryRef = useWaitlistFormFocus(lifted ? INITIAL_WAITLIST_FORM_STATE : localLeaveState);

  const isLeft = activeLeaveState.status === 'success' && activeLeaveState.leftEntryId === entry.id;
  const isWaiting = entry.status === 'waiting' && !isLeft;
  const resolved = isWaiting ? null : resolveCopyAndLink(entry, labels);

  return (
    <li className="space-y-3 py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[1.15rem] font-semibold text-ink">
            <ProperName nameEn={entry.venueNameEn} nameJa={entry.venueNameJa} locale={locale} />
          </p>
          <p className="mt-0.5 text-base text-muted tabular-nums">
            {formatRaceDate(entry.onDate, locale)} · {entry.standName} · {formatLabel(labels.waitingSummary, { quantity: entry.quantity })}
          </p>
        </div>
        <span className={`inline-flex items-center rounded-[4px] border px-3 py-1 text-[max(16px,0.9rem)] font-medium ${statusBadgeClasses(isLeft ? 'cancelled' : entry.status)}`}>
          {isLeft ? labels.status.cancelled : labels.status[entry.status]}
        </span>
      </div>

      {lifted ? null : (
        <FormStatusBanner
          message={isLeft ? activeLeaveState.message : undefined}
          attemptId={activeLeaveState.attemptId}
        />
      )}

      {isWaiting ? (
        <div className="space-y-3">
          {entry.position !== null ? (
            <p className="text-base font-semibold text-ink tabular-nums">
              {formatLabel(labels.positionLabel, { position: entry.position })}
            </p>
          ) : null}
          <p className="rr-prose text-[max(16px,0.9rem)] text-muted">
            {formatLabel(labels.waitingNext, { minutes: waitlistOfferMinutes })}
          </p>
          {lifted ? null : (
            <FormErrorSummary
              title={labels.errorSummaryTitle}
              errors={activeLeaveState.errors}
              summaryRef={summaryRef}
            />
          )}
          <form action={activeLeaveAction} noValidate className="flex flex-wrap items-center gap-3">
            <KeepEarlyInput />
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="slug" value={entry.raceDaySlug} />
            <input type="hidden" name="entryId" value={String(entry.id)} />
            <PendingSubmitButton label={labels.leaveButton} pendingLabel={labels.working} variant="quiet" />
            <Link
              href={`/race-days/${entry.raceDaySlug}?stand=${entry.standCode}`}
              className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
            >
              {labels.resolved.backToRaceDay}
            </Link>
          </form>
          {viewerIsDemo ? <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.demoNote}</p> : null}
        </div>
      ) : resolved ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="rr-prose text-base text-muted">{resolved.body}</p>
          <Link
            href={resolved.href}
            className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
          >
            {resolved.linkLabel}
          </Link>
        </div>
      ) : null}
    </li>
  );
}
