'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { CheckInAuthError, CheckInOutcome } from '@/modules/gate';
import { ProperName } from '@/ui/proper-name';
import { formatGateAuthError, formatGateTime } from './gate-helpers';
import { GateResultIcon } from './gate-icons';
import type { GateNetworkError } from './types';

type ResultKind = 'ADMITTED' | 'ALREADY_USED' | 'WRONG_DAY' | 'INVALID' | 'NETWORK_ERROR' | 'AUTH_ERROR';

function panelClasses(kind: ResultKind): string {
  if (kind === 'ADMITTED') return 'bg-turf text-paper border-[6px] border-turf';
  if (kind === 'WRONG_DAY') return 'bg-paper text-ink border-[6px] border-ink';
  if (kind === 'NETWORK_ERROR') return 'bg-ink text-paper border-[6px] border-ink';
  return 'bg-finish text-paper border-[6px] border-finish';
}

function actionBtnClasses(kind: 'WRONG_DAY' | 'OTHER'): string {
  if (kind === 'WRONG_DAY') {
    return 'inline-flex min-h-[52px] w-full items-center justify-center rounded-[6px] border-2 border-ink bg-ink px-6 text-[1.125rem] font-semibold text-paper hover:bg-turf focus-visible:outline-ink';
  }
  return 'inline-flex min-h-[52px] w-full items-center justify-center rounded-[6px] border-2 border-paper bg-paper px-6 text-[1.125rem] font-semibold text-ink hover:bg-mist focus-visible:outline-paper aria-disabled:cursor-wait aria-disabled:border-dashed aria-disabled:border-ink aria-disabled:bg-mist';
}

function DetailRow({ label, value, valueLang }: { label: string; value: ReactNode; valueLang?: string }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-current/25 py-2 min-[400px]:flex-row min-[400px]:items-baseline min-[400px]:justify-between min-[400px]:gap-4">
      <dt className="text-base">{label}</dt>
      <dd lang={valueLang} className="min-w-0 break-words text-[1.125rem] font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function ResultDetails({
  outcome,
  authError,
  retryAfterSeconds,
  networkError,
  gateName,
  venueTimezone,
}: {
  outcome: CheckInOutcome | null;
  authError: CheckInAuthError | null;
  retryAfterSeconds?: number | null;
  networkError: GateNetworkError | null;
  gateName: string;
  venueTimezone: string;
}) {
  const t = useTranslations('gate');
  const locale = useLocale() as Locale;
  const formatTime = (val: Date | string) =>
    formatGateTime(val, locale, venueTimezone, (time) => t('result.fields.viewerTime', { time }));
  if (networkError) return <p className="text-[1.125rem] font-medium leading-snug">{t('result.networkError.warning')}</p>;
  if (authError) {
    return (
      <p className="text-[1.125rem] font-medium leading-snug">
        {formatGateAuthError((k, v) => t(k as Parameters<typeof t>[0], v), authError, retryAfterSeconds)}
      </p>
    );
  }
  if (!outcome) return null;
  if (outcome.status === 'ADMITTED') {
    return (
      <>
        {outcome.deduplicated ? <p className="text-base font-medium">{t('result.admitted.deduplicated')}</p> : null}
        <dl className="flex flex-col border-t border-current/25">
          <DetailRow label={t('result.fields.stand')} value={t(`stands.${outcome.ticket.standCode}`)} />
          <DetailRow label={t('result.fields.seat')} value={outcome.ticket.seatLabel ?? t('result.fields.generalAdmission')} />
          <DetailRow label={t('result.fields.code')} value={outcome.ticket.code} />
          <DetailRow label={t('result.fields.gate')} value={outcome.gate || gateName} />
          <DetailRow label={t('result.fields.checkedInAt')} value={formatTime(outcome.checkedInAt)} />
        </dl>
      </>
    );
  }
  if (outcome.status === 'ALREADY_USED') {
    return (
      <>
        <p className="text-[1.125rem] font-medium leading-snug">{t('result.alreadyUsed.description')}</p>
        <dl className="flex flex-col border-t border-current/25">
          <DetailRow label={t('result.fields.code')} value={outcome.ticket.code} />
          <DetailRow label={t('result.alreadyUsed.previousGate')} value={outcome.previousGate ?? t('result.alreadyUsed.unknown')} />
          <DetailRow
            label={t('result.alreadyUsed.previousTime')}
            value={outcome.previousCheckedInAt ? formatTime(outcome.previousCheckedInAt) : t('result.alreadyUsed.unknown')}
          />
        </dl>
      </>
    );
  }
  if (outcome.status === 'WRONG_DAY') {
    return (
      <>
        <p className="text-[1.125rem] font-medium leading-snug">{t('result.wrongDay.description')}</p>
        <dl className="flex flex-col border-t border-current/25">
          <DetailRow label={t('result.fields.code')} value={outcome.ticket.code} />
          <DetailRow
            label={t('result.wrongDay.ticketVenue')}
            value={<ProperName nameEn={outcome.ticket.venueNameEn} nameJa={outcome.ticket.venueNameJa} locale={locale} />}
          />
          <DetailRow label={t('result.wrongDay.ticketDate')} value={formatShortDate(outcome.ticket.onDate, locale)} />
        </dl>
      </>
    );
  }
  return (
    <>
      <p className="text-[1.125rem] font-medium leading-snug">{t(`result.invalid.reasons.${outcome.reason}`)}</p>
      <p className="text-base">{t('result.invalid.description')}</p>
    </>
  );
}

function getHeadingText(t: ReturnType<typeof useTranslations<'gate'>>, kind: ResultKind): string {
  if (kind === 'NETWORK_ERROR') return t('result.networkError.title');
  if (kind === 'AUTH_ERROR') return t('result.authError.title');
  if (kind === 'ADMITTED') return t('result.admitted.title');
  if (kind === 'ALREADY_USED') return t('result.alreadyUsed.title');
  if (kind === 'WRONG_DAY') return t('result.wrongDay.title');
  return t('result.invalid.title');
}

function trapOverlayFocus(event: KeyboardEvent, container: HTMLElement | null): void {
  if (event.key !== 'Tab' || !container) return;
  const focusables = [...container.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')];
  if (focusables.length === 0) return;
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = document.activeElement as HTMLElement | null;
  const insideControl = active !== null && focusables.includes(active);
  if (event.shiftKey) {
    if (!insideControl || active === first) {
      event.preventDefault();
      last.focus();
    }
  } else if (!insideControl || active === last) {
    event.preventDefault();
    first.focus();
  }
}

export function GateResultOverlay({
  outcome, authError, retryAfterSeconds, networkError, gateName, venueTimezone, mode, resetHref, retrying, summaryText, onDismiss, onRetry,
}: {
  outcome: CheckInOutcome | null; authError: CheckInAuthError | null; retryAfterSeconds?: number | null; networkError: GateNetworkError | null;
  gateName: string; venueTimezone: string; mode: 'overlay' | 'inline'; resetHref: string; retrying: boolean;
  summaryText?: string; onDismiss: () => void; onRetry: () => void;
}) {
  const t = useTranslations('gate');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const kind: ResultKind | null = networkError ? 'NETWORK_ERROR' : authError ? 'AUTH_ERROR' : outcome?.status ?? null;
  const isOpen = kind !== null;

  // Before the paint, so that a key pressed as soon as the result shows is never lost.
  useLayoutEffect(() => {
    if (mode !== 'overlay' || !isOpen) return;
    const dialog = dialogRef.current;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    if (dialog && typeof dialog.showModal === 'function' && !dialog.open) {
      dialog.showModal();
    }
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      if (dialog && dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
    };
  }, [mode, isOpen]);

  useLayoutEffect(() => {
    if (mode !== 'overlay' || !kind) return;
    headingRef.current?.focus();
  }, [kind, mode, networkError?.seq]);

  useLayoutEffect(() => {
    if (mode !== 'overlay' || !kind) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      } else {
        trapOverlayFocus(event, dialogRef.current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kind, mode, onDismiss]);

  if (!kind) return null;
  const btnStyle = kind === 'WRONG_DAY' ? 'WRONG_DAY' : 'OTHER';
  const body = (
    <>
      {mode === 'overlay' && summaryText ? (
        <p id="gate-result-summary" className="sr-only">{summaryText}</p>
      ) : null}
      <div className="mx-auto flex w-full max-w-[520px] min-w-0 flex-col gap-5">
        <div className="flex items-center gap-4">
          <GateResultIcon kind={kind} />
          <h2 id="gate-result-heading" ref={headingRef} tabIndex={-1} aria-describedby={mode === 'overlay' && summaryText ? 'gate-result-summary' : undefined} className="min-w-0 break-words text-[clamp(1.75rem,7vw,2.5rem)] font-bold leading-tight focus-visible:outline-[3px] focus-visible:outline-current">
            {getHeadingText(t, kind)}
          </h2>
        </div>
        <ResultDetails outcome={outcome} authError={authError} retryAfterSeconds={retryAfterSeconds} networkError={networkError} gateName={gateName} venueTimezone={venueTimezone} />
      </div>
      <div className="mx-auto mt-6 flex w-full max-w-[520px] flex-col gap-3">
        {networkError ? (
          <button type="button" aria-disabled={retrying || undefined} aria-busy={retrying || undefined} onClick={onRetry} className={actionBtnClasses('OTHER')}>
            {retrying ? t('manual.checking') : t('result.networkError.retry')}
          </button>
        ) : null}
        {mode === 'overlay' ? (
          <button type="button" onClick={onDismiss} className={networkError ? 'inline-flex min-h-[48px] w-full items-center justify-center rounded-[6px] border-2 border-paper/80 bg-transparent px-6 text-base font-medium text-paper hover:bg-paper/15 focus-visible:outline-paper' : actionBtnClasses(btnStyle)}>
            {t('result.next')}
          </button>
        ) : (
          <a href={resetHref} className={actionBtnClasses(btnStyle)}>{t('result.next')}</a>
        )}
      </div>
    </>
  );

  if (mode === 'overlay') {
    return (
      <dialog
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gate-result-heading"
        onCancel={(event) => {
          event.preventDefault();
          onDismiss();
        }}
        className={`inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto p-0 backdrop:bg-ink/80 ${panelClasses(kind)}`}
      >
        <div className="flex min-h-full flex-col justify-between p-5 min-[520px]:p-8">
          {body}
        </div>
      </dialog>
    );
  }

  return (
    <div role="region" aria-labelledby="gate-result-heading" className={`flex w-full flex-col gap-5 rounded-[6px] p-5 ${panelClasses(kind)}`}>
      {body}
    </div>
  );
}
