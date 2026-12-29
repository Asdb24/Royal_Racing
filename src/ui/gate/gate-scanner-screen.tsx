'use client';

import {
  useActionState,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import type { GateDayStats } from '@/modules/gate';
import { buttonClasses } from '@/ui/button';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { GateCameraScanner } from './gate-camera-scanner';
import { readGatePref, triggerGateFeedback, writeGatePref } from './gate-feedback';
import { createClientScanId, pickScanId, shouldClearGateCode, type UnansweredScan } from './gate-helpers';
import { GateResultOverlay } from './gate-result-overlay';
import { GateShiftHeader } from './gate-shift-header';
import type { GateActionState, GateNetworkError } from './types';

function summarizeOutcome(
  t: ReturnType<typeof useTranslations<'gate'>>,
  state: GateActionState,
  netErr: GateNetworkError | null,
): string {
  if (netErr) return `${t('result.networkError.title')}. ${t('result.networkError.warning')}`;
  if (state.authError) return `${t('result.authError.title')}. ${t(`result.authError.${state.authError}`)}`;
  if (!state.outcome) return '';
  if (state.outcome.status === 'ADMITTED') {
    const seat = state.outcome.ticket.seatLabel ?? t('result.fields.generalAdmission');
    return `${t('result.admitted.title')}. ${t(`stands.${state.outcome.ticket.standCode}`)}, ${seat}.`;
  }
  if (state.outcome.status === 'ALREADY_USED') return t('result.alreadyUsed.title');
  if (state.outcome.status === 'WRONG_DAY') return t('result.wrongDay.title');
  return `${t('result.invalid.title')}. ${t(`result.invalid.reasons.${state.outcome.reason}`)}`;
}

function makeInitialState(initialStats: GateDayStats, initialScanId: string): GateActionState {
  return {
    status: 'idle', outcome: null, authError: null, stats: initialStats,
    nextScanId: initialScanId, lastSubmittedCode: '', lastScanId: '', seq: 0,
  };
}

function GateManualForm({
  inputRef, formAction, onSubmit, statsId, slug, gateName, scanId, locale, codeValue, onCodeChange, pending,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  formAction: (formData: FormData) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  statsId: number; slug: string; gateName: string; scanId: string; locale: Locale;
  codeValue: string; onCodeChange: (value: string) => void; pending: boolean;
}) {
  const t = useTranslations('gate.manual');
  return (
    <section aria-labelledby="gate-manual-heading" className="flex flex-col gap-3 rounded-[6px] border border-rule bg-surface p-4">
      <h2 id="gate-manual-heading" className="text-[1.125rem] font-semibold text-ink">{t('heading')}</h2>
      <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-3">
        <KeepEarlyInput />
        <input type="hidden" name="raceDayId" value={String(statsId)} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="gate" value={gateName} />
        <input type="hidden" name="scanId" value={scanId} />
        <input type="hidden" name="locale" value={locale} />
        <label htmlFor="gate-ticket-code" className="text-base font-medium text-ink">{t('label')}</label>
        <input
          ref={inputRef} id="gate-ticket-code" name="code" type="text"
          value={codeValue} onChange={(e) => onCodeChange(e.target.value)}
          placeholder={t('placeholder')} autoComplete="off" autoCapitalize="characters"
          spellCheck={false} inputMode="text" maxLength={512}
          aria-describedby="gate-manual-hint"
          className="min-h-[52px] w-full min-w-0 rounded-[6px] border-2 border-ink bg-paper px-3 font-mono text-[1.125rem] text-ink placeholder:text-muted"
        />
        <p id="gate-manual-hint" className="text-base text-muted">{t('hint')}</p>
        <button type="submit" disabled={pending} className={`${buttonClasses('primary')} min-h-[52px] w-full text-[1.125rem]`}>
          {pending ? t('checking') : t('submit')}
        </button>
      </form>
    </section>
  );
}

export function GateScannerScreen({
  initialStats, gateName, initialScanId, resetHref, action,
}: {
  initialStats: GateDayStats; gateName: string; initialScanId: string; resetHref: string;
  action: (prev: GateActionState, formData: FormData) => Promise<GateActionState>;
}) {
  const t = useTranslations('gate');
  const locale = useLocale() as Locale;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const initialState = makeInitialState(initialStats, initialScanId);

  const [ssrState, formAction, ssrPending] = useActionState(action, initialState);
  const hydrated = useSyncExternalStore(() => () => undefined, () => true, () => false);
  const [clientState, setClientState] = useState<GateActionState>(initialState);
  const [clientPending, setClientPending] = useState(false);
  const [networkError, setNetworkError] = useState<GateNetworkError | null>(null);
  const [dismissedSeq, setDismissedSeq] = useState(0);
  const [scanIdOverride, setScanIdOverride] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState<UnansweredScan | null>(null);
  const [codeValue, setCodeValue] = useState(() =>
    ssrState.status !== 'idle' && !shouldClearGateCode(ssrState) ? ssrState.lastSubmittedCode : '',
  );
  const [soundOverride, setSoundOverride] = useState<boolean | null>(null);
  const [vibrateOverride, setVibrateOverride] = useState<boolean | null>(null);

  const soundOn = soundOverride ?? (hydrated ? readGatePref('sound', true) : true);
  const vibrateOn = vibrateOverride ?? (hydrated ? readGatePref('vibrate', true) : true);
  const activeState = !hydrated ? ssrState : clientState.seq > 0 ? clientState : ssrState;
  const currentScanId = scanIdOverride ?? activeState.nextScanId;
  const stats = activeState.stats ?? initialStats;
  const pending = hydrated ? clientPending : ssrPending;
  const hasVisibleResult = networkError !== null || (activeState.status !== 'idle' && (activeState.outcome !== null || activeState.authError !== null) && (!hydrated || activeState.seq !== dismissedSeq));
  const summaryText = hasVisibleResult ? summarizeOutcome(t, activeState, networkError) : '';

  const focusManualInput = useCallback(() => { window.setTimeout(() => inputRef.current?.focus(), 30); }, []);

  const submitScan = useCallback(async (rawCode: string, scanId: string) => {
    if (clientPending) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setNetworkError((prev) => ({ code: rawCode, scanId, seq: (prev?.seq ?? 0) + 1 }));
      triggerGateFeedback('network', { sound: soundOn, vibrate: vibrateOn });
      return;
    }
    setClientPending(true);
    try {
      const fd = new FormData();
      fd.set('raceDayId', String(stats.id)); fd.set('slug', stats.slug); fd.set('gate', gateName);
      fd.set('code', rawCode); fd.set('scanId', scanId); fd.set('locale', locale);
      const next = await action(activeState, fd);
      setNetworkError(null);
      setClientState(next);
      setScanIdOverride(null);
      setUnanswered(null);
      setCodeValue(shouldClearGateCode(next) ? '' : next.lastSubmittedCode);
      triggerGateFeedback(next.outcome?.status === 'ADMITTED' ? 'admitted' : 'rejected', { sound: soundOn, vibrate: vibrateOn });
    } catch {
      setNetworkError((prev) => ({ code: rawCode, scanId, seq: (prev?.seq ?? 0) + 1 }));
      triggerGateFeedback('network', { sound: soundOn, vibrate: vibrateOn });
    } finally { setClientPending(false); }
  }, [action, activeState, clientPending, gateName, locale, soundOn, stats.id, stats.slug, vibrateOn]);

  const handleDismiss = useCallback(() => {
    if (networkError) {
      setUnanswered({ code: networkError.code, scanId: networkError.scanId });
      setNetworkError(null);
      setScanIdOverride(createClientScanId());
    } else {
      setDismissedSeq(activeState.seq);
    }
    focusManualInput();
  }, [activeState.seq, focusManualInput, networkError]);

  const submitCode = useCallback((raw: string) => { void submitScan(raw, pickScanId(raw, currentScanId, unanswered)); }, [currentScanId, submitScan, unanswered]);
  const handleRetry = useCallback(() => { if (networkError) void submitScan(networkError.code, networkError.scanId); }, [networkError, submitScan]);

  return (
    <div className="mx-auto flex w-full max-w-[520px] min-w-0 flex-col gap-5">
      <div role="status" aria-live="polite" className="sr-only">
        {hydrated && hasVisibleResult ? '' : summaryText}
      </div>
      {hasVisibleResult ? (
        <GateResultOverlay
          outcome={activeState.outcome} authError={activeState.authError} networkError={networkError}
          gateName={gateName} venueTimezone={stats.venueTimezone} mode={hydrated ? 'overlay' : 'inline'}
          resetHref={resetHref} retrying={pending} summaryText={summaryText} onDismiss={handleDismiss} onRetry={handleRetry}
        />
      ) : null}
      <div inert={hydrated && hasVisibleResult} className="flex flex-col gap-5">
        <GateShiftHeader
          stats={stats} gateName={gateName} soundOn={soundOn} vibrateOn={vibrateOn}
          hideStatusRole={hasVisibleResult} togglesDisabled={!hydrated}
          onToggleSound={() => { const n = !soundOn; setSoundOverride(n); writeGatePref('sound', n); }}
          onToggleVibrate={() => { const n = !vibrateOn; setVibrateOverride(n); writeGatePref('vibrate', n); }}
        />
        <GateCameraScanner disabled={!hydrated || pending || hasVisibleResult} onDecoded={submitCode} onFallbackToManual={focusManualInput} />
        <GateManualForm
          inputRef={inputRef} formAction={formAction} onSubmit={(e) => { e.preventDefault(); submitCode(codeValue); }}
          statsId={stats.id} slug={stats.slug} gateName={gateName} scanId={currentScanId}
          locale={locale} codeValue={codeValue} onCodeChange={setCodeValue} pending={pending}
        />
      </div>
    </div>
  );
}
