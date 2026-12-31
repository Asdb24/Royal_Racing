'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import type { BallotProof, BallotProofVerification } from '@/modules/ballot';
import { PendingButton } from '@/ui/submit-button';
import { BallotFinishRail } from './ballot-finish-rail';
import { verifyBallotProofInBrowser } from './verify-proof-client';

const SUBSCRIBE_NOOP = () => () => {};
const GET_CLIENT = () => true;
const GET_SERVER = () => false;

export interface BallotProofVerifierProps {
  proof: BallotProof;
  serverVerdict: BallotProofVerification;
}

export function BallotProofVerifier({ proof, serverVerdict }: BallotProofVerifierProps) {
  const t = useTranslations('ballot.proof');
  const hydrated = useSyncExternalStore(SUBSCRIBE_NOOP, GET_CLIENT, GET_SERVER);
  const [checking, setChecking] = useState(false);
  const [clientVerdict, setClientVerdict] = useState<BallotProofVerification | null>(null);

  const isVerified = clientVerdict ? clientVerdict.valid : serverVerdict.valid;
  const activeReason =
    clientVerdict && !clientVerdict.valid
      ? clientVerdict.reason
      : !serverVerdict.valid
        ? serverVerdict.reason
        : null;

  async function handleVerify() {
    if (checking) return;
    setChecking(true);
    try {
      const result = await verifyBallotProofInBrowser(proof);
      setClientVerdict(result);
    } catch {
      setClientVerdict({ valid: false, reason: 'INVALID_FORMAT' });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section aria-labelledby="ballot-verify-heading" className="border-t-2 border-ink pt-6 space-y-4">
      <h2 id="ballot-verify-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('serverCheckHeading')}
      </h2>

      <BallotFinishRail verified={Boolean(clientVerdict?.valid)} />

      <p
        role="status"
        aria-live="polite"
        className={`border-l-4 px-4 py-3 text-base font-semibold ${
          isVerified ? 'border-ink bg-mist text-ink' : 'border-finish bg-surface text-finish'
        }`}
      >
        {clientVerdict
          ? clientVerdict.valid
            ? t('clientVerified')
            : t('clientFailed', { reason: t(`reasons.${clientVerdict.reason}`) })
          : serverVerdict.valid
            ? t('verified')
            : t('failed')}
        {!clientVerdict && activeReason ? ` ${t(`reasons.${activeReason}`)}` : ''}
      </p>

      <div className="space-y-3 border-t border-rule pt-4">
        <h3 className="text-[1.15rem] font-semibold text-ink">{t('clientCheckHeading')}</h3>
        <noscript>
          <p className="rr-prose text-base text-muted">{t('noJsNote')}</p>
        </noscript>
        <div className="flex flex-wrap items-center gap-3">
          {hydrated ? (
            <PendingButton
              variant="primary"
              pending={checking}
              pendingLabel={t('verifying')}
              onClick={() => void handleVerify()}
            >
              {t('verifyAction')}
            </PendingButton>
          ) : null}
          <a
            href={`/api/ballots/${proof.lotteryId}/proof`}
            download={`ballot-${proof.lotteryId}-proof.json`}
            className="inline-flex min-h-[44px] items-center rounded-[6px] border border-ink px-5 text-base font-medium text-ink no-underline hover:bg-mist"
          >
            {t('downloadJson')}
          </a>
        </div>
      </div>
    </section>
  );
}
