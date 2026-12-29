'use client';

import { useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { CheckInAuthError, CheckInOutcome } from '@/modules/gate';
import { resolveProperName } from '@/ui/proper-name';
import { GateResultIcon } from './gate-icons';
import type { GateNetworkError } from './types';

const INTL_LOCALES: Record<Locale, string> = { en: 'en-US', ja: 'ja-JP', vi: 'vi-VN' };

function formatGateTime(value: Date | string, locale: Locale, timeZone: string): string {
  const date = value instanceof Date ? value : new Date(value);
  try {
    const formatted = new Intl.DateTimeFormat(INTL_LOCALES[locale], {
      dateStyle: 'medium',
      timeStyle: 'medium',
      timeZone,
    }).format(date);
    return `${formatted} (${timeZone})`;
  } catch {
    return date.toISOString();
  }
}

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
  return 'inline-flex min-h-[52px] w-full items-center justify-center rounded-[6px] border-2 border-paper bg-paper px-6 text-[1.125rem] font-semibold text-ink hover:bg-mist focus-visible:outline-paper';
}

function DetailRow({ label, value, valueLang }: { label: string; value: string; valueLang?: string }) {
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
  networkError,
  gateName,
  venueTimezone,
}: {
  outcome: CheckInOutcome | null;
  authError: CheckInAuthError | null;
  networkError: GateNetworkError | null;
  gateName: string;
  venueTimezone: string;
}) {
  const t = useTranslations('gate');
  const locale = useLocale() as Locale;
  if (networkError) return <p className="text-[1.125rem] font-medium leading-snug">{t('result.networkError.warning')}</p>;
  if (authError) return <p className="text-[1.125rem] font-medium leading-snug">{t(`result.authError.${authError}`)}</p>;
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
          <DetailRow label={t('result.fields.checkedInAt')} value={formatGateTime(outcome.checkedInAt, locale, venueTimezone)} />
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
            value={outcome.previousCheckedInAt ? formatGateTime(outcome.previousCheckedInAt, locale, venueTimezone) : t('result.alreadyUsed.unknown')}
          />
        </dl>
      </>
    );
  }
  if (outcome.status === 'WRONG_DAY') {
    const venue = resolveProperName({ nameEn: outcome.ticket.venueNameEn, nameJa: outcome.ticket.venueNameJa, locale });
    return (
      <>
        <p className="text-[1.125rem] font-medium leading-snug">{t('result.wrongDay.description')}</p>
        <dl className="flex flex-col border-t border-current/25">
          <DetailRow label={t('result.fields.code')} value={outcome.ticket.code} />
          <DetailRow label={t('result.wrongDay.ticketVenue')} value={venue.primary} valueLang={venue.primaryLang} />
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
  outcome, authError, networkError, gateName, venueTimezone, mode, resetHref, retrying, onDismiss, onRetry,
}: {
  outcome: CheckInOutcome | null; authError: CheckInAuthError | null; networkError: GateNetworkError | null;
  gateName: string; venueTimezone: string; mode: 'overlay' | 'inline'; resetHref: string; retrying: boolean;
  onDismiss: () => void; onRetry: () => void;
}) {
  const t = useTranslations('gate');
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const kind: ResultKind | null = networkError ? 'NETWORK_ERROR' : authError ? 'AUTH_ERROR' : outcome?.status ?? null;

  useEffect(() => {
    if (mode !== 'overlay' || !kind) return;
    headingRef.current?.focus();
  }, [kind, mode, networkError?.seq]);

  useEffect(() => {
    if (mode !== 'overlay' || !kind) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismiss();
      } else {
        trapOverlayFocus(event, overlayRef.current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kind, mode, onDismiss]);

  if (!kind) return null;
  const wrapperCls = mode === 'overlay'
    ? `fixed inset-0 z-50 flex flex-col justify-between overflow-y-auto p-5 min-[520px]:p-8 ${panelClasses(kind)}`
    : `flex w-full flex-col gap-5 rounded-[6px] p-5 ${panelClasses(kind)}`;
  const btnStyle = kind === 'WRONG_DAY' ? 'WRONG_DAY' : 'OTHER';

  return (
    <div ref={overlayRef} role={mode === 'overlay' ? 'dialog' : 'region'} aria-modal={mode === 'overlay' ? true : undefined} aria-labelledby="gate-result-heading" className={wrapperCls}>
      <div className="mx-auto flex w-full max-w-[520px] min-w-0 flex-col gap-5">
        <div className="flex items-center gap-4">
          <GateResultIcon kind={kind} />
          <h2 id="gate-result-heading" ref={headingRef} tabIndex={-1} className="min-w-0 break-words text-[clamp(1.75rem,7vw,2.5rem)] font-bold leading-tight focus:outline-none">
            {getHeadingText(t, kind)}
          </h2>
        </div>
        <ResultDetails outcome={outcome} authError={authError} networkError={networkError} gateName={gateName} venueTimezone={venueTimezone} />
      </div>
      <div className="mx-auto mt-6 flex w-full max-w-[520px] flex-col gap-3">
        {networkError ? (
          <button type="button" disabled={retrying} onClick={onRetry} className={actionBtnClasses('OTHER')}>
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
    </div>
  );
}
