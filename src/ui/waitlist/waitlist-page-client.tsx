'use client';

import { useActionState } from 'react';
import { leaveWaitlistStateAction } from '@/app/[locale]/race-days/[slug]/waitlist-state-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { Reveal } from '@/ui/motion';
import { getWaitlistLabels } from './labels';
import { INITIAL_WAITLIST_FORM_STATE, type WaitlistEntryDetail } from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';
import { WaitlistEntryRow } from './waitlist-entry-row';
import { WaitlistOfferCard } from './waitlist-offer-card';

export interface WaitlistPageClientProps {
  openOffers: readonly WaitlistEntryDetail[];
  activeWaiting: readonly WaitlistEntryDetail[];
  pastEntries: readonly WaitlistEntryDetail[];
  serverTimeIso: string;
  waitlistOfferMinutes: number;
  viewerIsDemo: boolean;
  locale: Locale;
  missingRequestedEntry: boolean;
  initialStatusMessage?: string;
  initialStatusAttemptId?: number;
}

export function WaitlistPageClient({
  openOffers,
  activeWaiting,
  pastEntries,
  serverTimeIso,
  waitlistOfferMinutes,
  viewerIsDemo,
  locale,
  missingRequestedEntry,
  initialStatusMessage,
  initialStatusAttemptId = 0,
}: WaitlistPageClientProps) {
  const labels = getWaitlistLabels(locale);
  const [leaveState, leaveAction] = useActionState(leaveWaitlistStateAction, INITIAL_WAITLIST_FORM_STATE);
  const summaryRef = useWaitlistFormFocus(leaveState);

  const visibleOffers =
    leaveState.leftEntryId !== undefined
      ? openOffers.filter((e) => e.id !== leaveState.leftEntryId)
      : openOffers;
  const visibleWaiting =
    leaveState.leftEntryId !== undefined
      ? activeWaiting.filter((e) => e.id !== leaveState.leftEntryId)
      : activeWaiting;
  const statusMessage = leaveState.status === 'success' ? leaveState.message : initialStatusMessage;
  const statusAttemptId = leaveState.status === 'success' ? leaveState.attemptId : initialStatusAttemptId;
  const errors = leaveState.errors;
  const allEmpty = visibleOffers.length === 0 && visibleWaiting.length === 0 && pastEntries.length === 0;
  const hasBanner = Boolean(statusMessage) || errors.length > 0;

  return (
    <div>
      <div className={hasBanner ? 'mb-8 space-y-3' : undefined}>
        <FormErrorSummary
          title={labels.errorSummaryTitle}
          errors={errors}
          summaryRef={summaryRef}
        />
        <FormStatusBanner message={statusMessage} attemptId={statusAttemptId} />
      </div>

      <div className="space-y-10">
        {missingRequestedEntry ? (
          <div role="status" className="space-y-2 border-l-4 border-finish bg-surface px-4 py-3">
            <p className="rr-prose text-base font-medium text-finish">
              {labels.account.entryMissingNotice}
            </p>
            <Link
              href="/season"
              className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
            >
              {labels.resolved.browseSeason}
            </Link>
          </div>
        ) : null}

        {allEmpty ? (
          <section className="space-y-4 border-t border-rule pt-8">
            <p className="rr-prose text-base text-muted">{labels.empty}</p>
            <Link href="/season" className={buttonClasses('quiet')}>
              {labels.resolved.browseSeason}
            </Link>
          </section>
        ) : null}

        {visibleOffers.length > 0 ? (
          <Reveal variant="rise" immediate as="section" aria-labelledby="wl-offers-heading" className="space-y-4 border-t border-rule pt-8">
            <h2 id="wl-offers-heading" className="text-[1.4rem] font-semibold text-ink">
              {labels.account.openOffersHeading}
            </h2>
            {visibleOffers.map((entry) => (
              <WaitlistOfferCard
                key={entry.id}
                entry={entry}
                serverTimeIso={serverTimeIso}
                locale={locale}
                viewerIsDemo={viewerIsDemo}
                showContextHeader
                leaveAction={leaveAction}
                leaveState={leaveState}
              />
            ))}
          </Reveal>
        ) : null}

        {visibleWaiting.length > 0 ? (
          <Reveal variant="rise" as="section" aria-labelledby="wl-waiting-heading" className="border-t border-rule pt-8">
            <h2 id="wl-waiting-heading" className="text-[1.4rem] font-semibold text-ink">
              {labels.account.waitingHeading}
            </h2>
            <ul className="mt-3 list-none divide-y divide-rule border-y border-rule p-0">
              {visibleWaiting.map((entry) => (
                <WaitlistEntryRow
                  key={entry.id}
                  entry={entry}
                  waitlistOfferMinutes={waitlistOfferMinutes}
                  locale={locale}
                  viewerIsDemo={viewerIsDemo}
                  leaveAction={leaveAction}
                  leaveState={leaveState}
                />
              ))}
            </ul>
          </Reveal>
        ) : null}

        {pastEntries.length > 0 ? (
          <Reveal variant="rise" as="section" aria-labelledby="wl-past-heading" className="border-t border-rule pt-8">
            <h2 id="wl-past-heading" className="text-[1.4rem] font-semibold text-ink">
              {labels.account.pastHeading}
            </h2>
            <ul className="mt-3 list-none divide-y divide-rule border-y border-rule p-0">
              {pastEntries.map((entry) => (
                <WaitlistEntryRow
                  key={entry.id}
                  entry={entry}
                  waitlistOfferMinutes={waitlistOfferMinutes}
                  locale={locale}
                  viewerIsDemo={viewerIsDemo}
                  leaveAction={leaveAction}
                  leaveState={leaveState}
                />
              ))}
            </ul>
          </Reveal>
        ) : null}
      </div>
    </div>
  );
}
