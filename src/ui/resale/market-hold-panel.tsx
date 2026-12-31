'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  INITIAL_HOLD_RESALE_STATE,
  type HoldResaleFormErrorCode,
  type HoldResaleFormState,
} from '@/app/[locale]/resale/action-types';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';
import { FormErrorSummary } from '@/ui/form-error';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';
import type { ResaleBlockReason } from './market-format';

export interface MarketHoldPanelProps {
  listingId: number;
  locale: Locale;
  blockReason: ResaleBlockReason;
  holdMinutes: number;
  salesCloseMinutes: number;
  ticketsPerDay: number;
  viewerHeldOrderCode: string | null;
  viewerIsDemo: boolean;
  holdAction: (prevState: HoldResaleFormState, formData: FormData) => Promise<HoldResaleFormState>;
}

const ACTIONABLE_HEADING_REASONS = new Set<ResaleBlockReason>([
  'ready',
  'viewer_holding',
  'signed_out',
  'unverified',
]);

function resolveErrorMessage(
  code: HoldResaleFormErrorCode,
  salesCloseMinutes: number,
  tError: ReturnType<typeof useTranslations<'resale.error'>>,
  tDetail: ReturnType<typeof useTranslations<'resale.market.detail'>>,
): string {
  if (code === 'DEMO_RESET_IN_PROGRESS') return tDetail('demoResetBody');
  if (code === 'SALES_CLOSED') return tDetail('salesClosedBody', { minutes: salesCloseMinutes });
  if (code === 'UNAUTHENTICATED') return tDetail('signedOutBody');
  if (code === 'INVALID_INPUT') return tError('NOT_FOUND');
  return tError(code);
}

function BlockedState({
  blockReason,
  listingId,
  locale,
  salesCloseMinutes,
  ticketsPerDay,
  viewerHeldOrderCode,
  onCheckAgain,
}: {
  blockReason: Exclude<ResaleBlockReason, 'ready'>;
  listingId: number;
  locale: Locale;
  salesCloseMinutes: number;
  ticketsPerDay: number;
  viewerHeldOrderCode: string | null;
  onCheckAgain: () => void;
}) {
  const t = useTranslations('resale.market.detail');
  const tEmpty = useTranslations('resale.market.empty');
  const nextPath = localizedPath(locale, `/resale/${listingId}`);
  const Heading = ACTIONABLE_HEADING_REASONS.has(blockReason) ? 'h3' : 'h2';

  if (blockReason === 'viewer_holding' && viewerHeldOrderCode) {
    return (
      <div className="space-y-4">
        <Heading className="text-[1.15rem] font-semibold text-ink">{t('alreadyHoldingHeading')}</Heading>
        <p className="text-base text-ink">{t('alreadyHoldingBody', { code: viewerHeldOrderCode })}</p>
        <Link href={`/checkout/${viewerHeldOrderCode}`} className={`${buttonClasses('primary')} w-full`}>
          {t('continueToCheckout')}
        </Link>
      </div>
    );
  }
  if (blockReason === 'signed_out') {
    return (
      <div className="space-y-4">
        <Heading className="text-[1.15rem] font-semibold text-ink">{t('signedOutTitle')}</Heading>
        <p className="text-base text-muted">{t('signedOutBody')}</p>
        <div className="flex flex-col gap-3">
          <Link href={`/sign-in?next=${encodeURIComponent(nextPath)}`} className={`${buttonClasses('primary')} w-full`}>{t('signInAction')}</Link>
          <Link href={`/sign-up?next=${encodeURIComponent(nextPath)}`} className={`${buttonClasses('quiet')} w-full`}>{t('createAccountAction')}</Link>
        </div>
      </div>
    );
  }
  if (blockReason === 'unverified') {
    return (
      <div className="space-y-4">
        <Heading className="text-[1.15rem] font-semibold text-ink">{t('unverifiedTitle')}</Heading>
        <p className="text-base text-ink">{t('unverifiedBody')}</p>
        <Link href={`/verify?next=${encodeURIComponent(nextPath)}`} className={`${buttonClasses('primary')} w-full`}>{t('verifyAction')}</Link>
      </div>
    );
  }
  if (blockReason === 'own_ticket') {
    return (
      <div className="space-y-4">
        <Heading id="resale-action-heading" className="text-[1.25rem] font-semibold text-ink">{t('ownTicketTitle')}</Heading>
        <p className="text-base text-ink">{t('ownTicketBody')}</p>
        <Link href="/tickets" className={`${buttonClasses('quiet')} w-full`}>{t('manageTicketsAction')}</Link>
      </div>
    );
  }
  if (blockReason === 'held_by_other' || blockReason === 'viewer_holding') {
    return (
      <div className="space-y-4">
        <Heading
          id={ACTIONABLE_HEADING_REASONS.has(blockReason) ? undefined : 'resale-action-heading'}
          className="text-[1.25rem] font-semibold text-ink"
        >
          {t('heldByOtherTitle')}
        </Heading>
        <p className="text-base text-ink">{t('heldByOtherBody')}</p>
        <div className="flex flex-col gap-3">
          <Link href={`/resale/${listingId}`} onClick={onCheckAgain} className={`${buttonClasses('quiet')} w-full`}>{t('refreshStatusAction')}</Link>
          <Link href="/resale" className={`${buttonClasses('quiet')} w-full`}>{t('browseOtherAction')}</Link>
        </div>
      </div>
    );
  }
  const map: Record<'sold' | 'sales_closed' | 'daily_limit' | 'demo_mismatch' | 'demo_reset', { title: string; body: string; extra?: { href: string; label: string } }> = {
    sold: { title: t('soldTitle'), body: t('soldBody') },
    sales_closed: { title: t('salesClosedTitle'), body: t('salesClosedBody', { minutes: salesCloseMinutes }), extra: { href: '/season', label: tEmpty('browseRaceDays') } },
    daily_limit: { title: t('dailyLimitTitle'), body: t('dailyLimitBody', { limit: ticketsPerDay }), extra: { href: '/tickets', label: t('manageTicketsAction') } },
    demo_mismatch: { title: t('demoMismatchTitle'), body: t('demoMismatchBody') },
    demo_reset: { title: t('demoResetTitle'), body: t('demoResetBody'), extra: { href: `/resale/${listingId}`, label: t('refreshStatusAction') } },
  };
  const copy = map[blockReason];
  return (
    <div className="space-y-4">
      <Heading id="resale-action-heading" className="text-[1.25rem] font-semibold text-ink">{copy.title}</Heading>
      <p className="text-base text-ink">{copy.body}</p>
      <div className="flex flex-col gap-3">
        {copy.extra ? (
          <Link href={copy.extra.href} onClick={onCheckAgain} className={`${buttonClasses('quiet')} w-full`}>{copy.extra.label}</Link>
        ) : null}
        <Link href="/resale" className={`${buttonClasses('quiet')} w-full`}>{t('browseOtherAction')}</Link>
      </div>
    </div>
  );
}

export function MarketHoldPanel({
  listingId,
  locale,
  blockReason,
  holdMinutes,
  salesCloseMinutes,
  ticketsPerDay,
  viewerHeldOrderCode,
  viewerIsDemo,
  holdAction,
}: MarketHoldPanelProps) {
  const tDetail = useTranslations('resale.market.detail');
  const tMarket = useTranslations('resale.market');
  const tError = useTranslations('resale.error');
  const router = useRouter();
  const [state, formAction, isPending] = useActionState(holdAction, INITIAL_HOLD_RESALE_STATE);
  const [refreshedAttemptId, setRefreshedAttemptId] = useState<number | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const [settledAttemptId, setSettledAttemptId] = useState<number | null>(null);
  const [seenReason, setSeenReason] = useState(blockReason);
  if (blockReason !== seenReason) {
    setSeenReason(blockReason);
    // The refresh after a failed try changes 'ready' to the reason, and the error explains that step.
    if (seenReason !== 'ready') setSettledAttemptId(state.attemptId);
  }

  useEffect(() => {
    if (state.status !== 'error') return;
    if (state.refreshRequired) {
      router.refresh();
      queueMicrotask(() => setRefreshedAttemptId(state.attemptId));
    }
    summaryRef.current?.focus();
  }, [state, router]);

  const errors =
    state.status === 'error' && state.errorCode && state.attemptId !== settledAttemptId
      ? [
          { message: resolveErrorMessage(state.errorCode, salesCloseMinutes, tError, tDetail) },
          ...(refreshedAttemptId === state.attemptId ? [{ message: tDetail('refreshedNote') }] : []),
        ]
      : [];
  const showActionHeading = ACTIONABLE_HEADING_REASONS.has(blockReason);

  return (
    <aside
      aria-labelledby="resale-action-heading"
      className="space-y-4 border-t-[4px] border-ink bg-mist px-6 py-6 min-[960px]:sticky min-[960px]:top-24"
    >
      {showActionHeading ? (
        <h2 id="resale-action-heading" className="text-[1.25rem] font-semibold text-ink">
          {tDetail('actionHeading')}
        </h2>
      ) : null}
      <FormErrorSummary
        title={tDetail('errorSummaryTitle')}
        errors={errors}
        summaryRef={summaryRef}
      />
      {blockReason === 'ready' ? (
        <form action={formAction} onSubmit={guardFormSubmit(isPending)} noValidate className="space-y-4">
          <input type="hidden" name="listingId" value={String(listingId)} />
          <input type="hidden" name="locale" value={locale} />
          <p className="text-base text-ink">{tDetail('beforeCommit', { minutes: holdMinutes })}</p>
          <SubmitButton pending={isPending} pendingLabel={tDetail('holdPending')} className="w-full">
            {tDetail('holdButton')}
          </SubmitButton>
          {viewerIsDemo ? <p className="text-[max(16px,0.9rem)] text-muted">{tMarket('demoNote')}</p> : null}
        </form>
      ) : (
        <BlockedState
          blockReason={blockReason}
          listingId={listingId}
          locale={locale}
          salesCloseMinutes={salesCloseMinutes}
          ticketsPerDay={ticketsPerDay}
          viewerHeldOrderCode={viewerHeldOrderCode}
          onCheckAgain={() => setSettledAttemptId(state.attemptId)}
        />
      )}
    </aside>
  );
}
