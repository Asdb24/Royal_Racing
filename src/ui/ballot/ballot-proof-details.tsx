'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import type { BallotProof } from '@/modules/ballot';
import { Button } from '@/ui/button';
import { shortenHash } from './ballot-format';

export interface BallotProofDetailsProps {
  proof: BallotProof;
  standLabels: Readonly<Record<string, string>>;
}

const SUBSCRIBE_NOOP = () => () => {};
const GET_CLIENT = () => true;
const GET_SERVER = () => false;

function HashCopyRow({ label, value }: { label: string; value: string }) {
  const t = useTranslations('ballot.proof');
  const hydrated = useSyncExternalStore(SUBSCRIBE_NOOP, GET_CLIENT, GET_SERVER);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const resetTimerRef = useRef<number | null>(null);
  const labelId = useId();
  const buttonId = useId();

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  async function onCopy() {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopyState('copied');
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null;
        setCopyState('idle');
      }, 2000);
    } catch {
      setCopyState('failed');
    }
  }

  return (
    <div className="grid gap-x-6 gap-y-1 py-4 min-[760px]:grid-cols-[minmax(0,1fr)_auto]">
      <dt id={labelId} className="text-base font-semibold text-ink">{label}</dt>
      <dd className="break-all font-mono text-base text-ink select-all">{value}</dd>
      {hydrated ? (
        <dd className="mt-1 min-[760px]:col-start-2 min-[760px]:row-span-2 min-[760px]:row-start-1 min-[760px]:mt-0">
          <Button type="button" variant="quiet" id={buttonId} aria-labelledby={`${buttonId} ${labelId}`} onClick={() => void onCopy()}>
            {copyState === 'copied' ? t('copied') : t('copyAction')}
          </Button>
          <span
            role="status"
            aria-live="polite"
            className={copyState === 'failed' ? 'mt-1 block max-w-[16rem] text-base text-finish' : 'sr-only'}
          >
            {copyState === 'copied' ? t('copied') : copyState === 'failed' ? t('copyFailed') : ''}
          </span>
        </dd>
      ) : null}
    </div>
  );
}

export function BallotProofDetails({ proof, standLabels }: BallotProofDetailsProps) {
  const t = useTranslations('ballot.proof');
  const standStats = proof.stands.map((stand) => {
    const entries = proof.entries.filter((e) => e.standId === stand.standId);
    const requested = entries.reduce((sum, e) => sum + e.quantity, 0);
    const winning = entries.filter((e) => e.result === 'won').reduce((sum, e) => sum + e.quantity, 0);
    return { stand, requested, winning };
  });

  return (
    <div className="space-y-10 border-t border-rule pt-8">
      <section aria-labelledby="proof-hashes-heading" className="space-y-4">
        <h2 id="proof-hashes-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('detailsHeading')}
        </h2>
        <dl className="divide-y divide-rule border-y border-rule">
          <HashCopyRow label={t('seedCommitment')} value={proof.seedCommitment} />
          <HashCopyRow label={t('seedRevealed')} value={proof.seedRevealed} />
          <HashCopyRow label={t('entriesDigest')} value={proof.entriesDigest} />
        </dl>
        <details>
          <summary id="proof-cli-summary" className="inline-flex min-h-[44px] cursor-pointer items-center text-base font-medium text-ink underline hover:text-turf">
            {t('cliHeading')}
          </summary>
          <div className="mt-2 space-y-2 border-l-2 border-field pl-4">
            <p className="rr-prose text-base text-muted">{t('cliNote')}</p>
            <pre tabIndex={0} role="region" aria-labelledby="proof-cli-summary" className="overflow-x-auto bg-mist p-3 font-mono text-base text-ink">
              <code>{`node scripts/verify-ballot.mjs ballot-${proof.lotteryId}-proof.json`}</code>
            </pre>
          </div>
        </details>
      </section>

      <section aria-labelledby="proof-stands-heading" className="space-y-4">
        <h2 id="proof-stands-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('standsHeading')}
        </h2>
        <div tabIndex={0} role="group" aria-labelledby="proof-stands-heading" className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-base">
            <thead>
              <tr className="border-b-2 border-ink">
                <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colStand')}</th>
                <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colCapacity')}</th>
                <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colRequested')}</th>
                <th scope="col" className="py-2.5 font-semibold text-ink">{t('colWinners')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {standStats.map(({ stand, requested, winning }) => (
                <tr key={stand.standId}>
                  <td className="py-3 pr-4 font-medium text-ink">{standLabels[stand.standCode] ?? stand.standCode}</td>
                  <td className="py-3 pr-4 text-ink tabular-nums">{stand.standCapacity}</td>
                  <td className="py-3 pr-4 text-ink tabular-nums">{requested}</td>
                  <td className="py-3 font-semibold text-ink tabular-nums">{winning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="proof-entries-heading" className="space-y-4">
        <h2 id="proof-entries-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('entriesHeading')}
        </h2>
        <p className="rr-prose text-base text-muted">{t('noPersonalDataNote')}</p>
        {proof.entries.length === 0 ? (
          <p className="text-base text-muted">{t('entriesEmpty')}</p>
        ) : (
          <div tabIndex={0} role="group" aria-labelledby="proof-entries-heading" className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-base">
              <thead>
                <tr className="border-b-2 border-ink">
                  <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colEntry')}</th>
                  <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colStand')}</th>
                  <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colTickets')}</th>
                  <th scope="col" className="py-2.5 pr-4 font-semibold text-ink">{t('colRank')}</th>
                  <th scope="col" className="py-2.5 font-semibold text-ink">{t('colOutcome')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {proof.entries.map((entry) => (
                  <tr key={entry.entryId}>
                    <td className="py-3 pr-4 font-mono text-ink tabular-nums">#{entry.entryId}</td>
                    <td className="py-3 pr-4 text-ink">{standLabels[entry.standCode] ?? entry.standCode}</td>
                    <td className="py-3 pr-4 text-ink tabular-nums">{entry.quantity}</td>
                    <td className="py-3 pr-4 font-mono text-muted tabular-nums">{shortenHash(entry.drawRank, 12)}</td>
                    <td className={`py-3 font-semibold ${entry.result === 'won' ? 'text-ink' : 'text-muted'}`}>
                      {entry.result === 'won' ? t('outcomeWon') : t('outcomeLost')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
