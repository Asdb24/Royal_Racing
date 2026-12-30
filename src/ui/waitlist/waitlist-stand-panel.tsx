'use client';

import { useActionState } from 'react';
import {
  joinWaitlistStateAction,
  leaveWaitlistStateAction,
} from '@/app/[locale]/race-days/[slug]/waitlist-state-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import type { StandCode, StandKind } from '@/ui/seats/types';
import { formatLabel, getWaitlistLabels } from './labels';
import { PendingSubmitButton } from './pending-submit-button';
import { INITIAL_WAITLIST_FORM_STATE, type WaitlistEntryDetail } from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';
import { WaitlistJoinForm } from './waitlist-join-form';
import { WaitlistOfferCard } from './waitlist-offer-card';

export interface WaitlistStandPanelProps {
  raceDayId: number;
  standId: number;
  standCode: StandCode;
  standKind: StandKind;
  standName: string;
  slug: string;
  locale: Locale;
  maxTickets: number;
  hasFreeSeats?: boolean;
  waitlistOfferMinutes: number;
  serverTimeIso: string;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo: boolean;
  signInBasePath: string;
  verifyHref: string;
  viewerEntry: WaitlistEntryDetail | null;
}

function WaitingStatusBlock({
  entryId,
  quantity,
  position,
  waitlistOfferMinutes,
  slug,
  locale,
  viewerIsDemo,
  leaveAction,
}: {
  entryId: number;
  quantity: number;
  position: number | null;
  waitlistOfferMinutes: number;
  slug: string;
  locale: Locale;
  viewerIsDemo: boolean;
  leaveAction: (formData: FormData) => void;
}) {
  const labels = getWaitlistLabels(locale);

  return (
    <div className="space-y-4 border-t border-rule pt-4" data-testid="waitlist-active-block">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-base font-semibold text-ink">
          {position !== null
            ? formatLabel(labels.positionLabel, { position })
            : labels.status.waiting}
        </p>
        <span className="inline-flex items-center rounded-[4px] border border-field bg-mist px-3 py-1 text-[max(16px,0.9rem)] font-medium text-ink">
          {labels.status.waiting}
        </span>
      </div>
      <p className="text-base text-ink">{formatLabel(labels.waitingSummary, { quantity })}</p>
      <p className="rr-prose text-[max(16px,0.9rem)] text-muted">
        {formatLabel(labels.waitingNext, { minutes: waitlistOfferMinutes })}
      </p>
      <form action={leaveAction} noValidate className="flex flex-wrap items-center gap-3">
        <KeepEarlyInput />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="entryId" value={String(entryId)} />
        <PendingSubmitButton label={labels.leaveButton} pendingLabel={labels.working} variant="quiet" />
        <Link
          href="/account/waitlist"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {labels.viewAllLink}
        </Link>
      </form>
      {viewerIsDemo ? <p className="rr-prose text-[max(16px,0.9rem)] text-muted">{labels.demoNote}</p> : null}
    </div>
  );
}

export function WaitlistStandPanel(props: WaitlistStandPanelProps) {
  const labels = getWaitlistLabels(props.locale);
  const [joinState, joinAction] = useActionState(joinWaitlistStateAction, INITIAL_WAITLIST_FORM_STATE);
  const [leaveState, leaveAction] = useActionState(leaveWaitlistStateAction, INITIAL_WAITLIST_FORM_STATE);
  const leaveSummaryRef = useWaitlistFormFocus(leaveState);

  const serverEntry =
    props.viewerEntry && props.viewerEntry.id !== leaveState.leftEntryId
      ? props.viewerEntry
      : null;
  const joinedHere =
    joinState.joinedEntry &&
    joinState.joinedEntry.standId === props.standId &&
    joinState.joinedEntry.entryId !== leaveState.leftEntryId
      ? joinState.joinedEntry
      : null;
  const statusBannerMsg =
    joinedHere && joinState.status === 'success'
      ? joinState.message
      : !serverEntry && joinState.status !== 'error' && leaveState.status === 'success' && leaveState.leftEntryId !== undefined
        ? leaveState.message
        : undefined;
  const statusAttemptId =
    leaveState.status === 'success'
      ? leaveState.attemptId + 10_000
      : joinState.attemptId;
  const hasBanner = Boolean(statusBannerMsg) || leaveState.errors.length > 0;

  return (
    <div data-testid="waitlist-stand-panel">
      <div className={hasBanner ? 'mb-3 space-y-3' : undefined}>
        <FormErrorSummary
          title={labels.errorSummaryTitle}
          errors={leaveState.errors}
          summaryRef={leaveSummaryRef}
        />
        <FormStatusBanner message={statusBannerMsg} attemptId={statusAttemptId} />
      </div>

      {serverEntry?.status === 'offered' ? (
        <WaitlistOfferCard
          entry={serverEntry}
          serverTimeIso={props.serverTimeIso}
          locale={props.locale}
          viewerIsDemo={props.viewerIsDemo}
          leaveAction={leaveAction}
          leaveState={leaveState}
        />
      ) : (
        <section
          aria-labelledby="waitlist-panel-heading"
          className="space-y-4 border-t-2 border-ink bg-surface p-5"
        >
          <div className="space-y-2">
            <h3 id="waitlist-panel-heading" className="text-[1.25rem] font-semibold text-ink">
              {formatLabel(props.hasFreeSeats ? labels.standQueueHeading : labels.standFullHeading, { stand: props.standName })}
            </h3>
            <p className="rr-prose text-base text-muted">
              {formatLabel(labels.howItWorks, { minutes: props.waitlistOfferMinutes })}
            </p>
          </div>

          {serverEntry || joinedHere ? (
            <WaitingStatusBlock
              entryId={serverEntry?.id ?? joinedHere!.entryId}
              quantity={serverEntry?.quantity ?? joinedHere!.quantity}
              position={serverEntry?.position ?? joinedHere!.position}
              waitlistOfferMinutes={props.waitlistOfferMinutes}
              slug={props.slug}
              locale={props.locale}
              viewerIsDemo={props.viewerIsDemo}
              leaveAction={leaveAction}
            />
          ) : (
            <WaitlistJoinForm
              raceDayId={props.raceDayId}
              standId={props.standId}
              standCode={props.standCode}
              slug={props.slug}
              locale={props.locale}
              maxTickets={props.maxTickets}
              viewerState={props.viewerState}
              viewerIsDemo={props.viewerIsDemo}
              signInBasePath={props.signInBasePath}
              verifyHref={props.verifyHref}
              state={joinState}
              formAction={joinAction}
            />
          )}
        </section>
      )}
    </div>
  );
}
