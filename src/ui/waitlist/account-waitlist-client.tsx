'use client';

import { useActionState } from 'react';
import { leaveWaitlistStateAction } from '@/app/[locale]/race-days/[slug]/waitlist-state-actions';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { getWaitlistLabels } from './labels';
import { INITIAL_WAITLIST_FORM_STATE, type WaitlistEntryDetail } from './types';
import { useWaitlistFormFocus } from './use-waitlist-form-focus';
import { WaitlistEntryRow } from './waitlist-entry-row';
import { WaitlistOfferCard } from './waitlist-offer-card';

export interface AccountWaitlistClientProps {
  openOffers: readonly WaitlistEntryDetail[];
  activeWaiting: readonly WaitlistEntryDetail[];
  serverTimeIso: string;
  waitlistOfferMinutes: number;
  viewerIsDemo: boolean;
  locale: Locale;
  initialStatusMessage?: string;
  initialStatusAttemptId?: number;
}

export function AccountWaitlistClient({
  openOffers,
  activeWaiting,
  serverTimeIso,
  waitlistOfferMinutes,
  viewerIsDemo,
  locale,
  initialStatusMessage,
  initialStatusAttemptId = 0,
}: AccountWaitlistClientProps) {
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
  const isEmpty = visibleOffers.length === 0 && visibleWaiting.length === 0;
  const hasBanner = Boolean(statusMessage) || errors.length > 0;

  return (
    <section
      aria-labelledby="my-waitlist-heading"
      className="border-t border-rule pt-8"
    >
      <div className={hasBanner ? 'mb-6 space-y-3' : undefined}>
        <FormErrorSummary
          title={labels.errorSummaryTitle}
          errors={errors}
          summaryRef={summaryRef}
        />
        <FormStatusBanner message={statusMessage} attemptId={statusAttemptId} />
      </div>

      {isEmpty ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="my-waitlist-heading" className="text-[1.4rem] font-semibold text-ink">
              {labels.account.sectionHeading}
            </h2>
            <p className="mt-1 text-base text-muted">{labels.account.sectionIntro}</p>
          </div>
          <Link href="/account/waitlist" transitionTypes={['nav-forward']} className={buttonClasses('quiet')}>
            {labels.viewAllLink}
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="min-w-0">
              <h2 id="my-waitlist-heading" className="text-[1.4rem] font-semibold text-ink">
                {labels.account.sectionHeading}
              </h2>
              <p className="mt-1 text-base text-muted">{labels.account.sectionIntro}</p>
            </div>
            <Link
              href="/account/waitlist"
              transitionTypes={['nav-forward']}
              className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
            >
              {labels.account.viewFullHistory}
            </Link>
          </div>

          {visibleOffers.length > 0 ? (
            <div className="space-y-4">
              <h3 className="text-[1.15rem] font-semibold text-ink">{labels.account.openOffersHeading}</h3>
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
            </div>
          ) : null}

          {visibleWaiting.length > 0 ? (
            <div>
              <h3 className="text-[1.15rem] font-semibold text-ink">{labels.account.waitingHeading}</h3>
              <ul className="mt-2 list-none divide-y divide-rule border-y border-rule p-0">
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
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
