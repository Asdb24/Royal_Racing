'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/button';
import { shortenHash } from './ballot-format';

export interface BallotCommitmentDisclosureProps {
  heading: string;
  note: string;
  toggleLabel: string;
  copyLabel: string;
  copiedLabel: string;
  commitment: string;
}

export function BallotCommitmentDisclosure({
  heading,
  note,
  toggleLabel,
  copyLabel,
  copiedLabel,
  commitment,
}: BallotCommitmentDisclosureProps) {
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(commitment);
      setCopied(true);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="border-t border-rule pt-4">
      <p className="text-base font-semibold text-ink">{heading}</p>
      <p className="rr-prose mt-1 text-base text-muted">{note}</p>
      <p className="mt-2 font-mono text-base text-ink tabular-nums">
        {shortenHash(commitment, 16)}
      </p>
      <details className="mt-2">
        <summary className="inline-flex min-h-[44px] cursor-pointer items-center text-base font-medium text-ink underline hover:text-turf">
          {toggleLabel}
        </summary>
        <div className="mt-2 flex flex-col gap-3 border-l-2 border-field pl-4">
          <p className="break-all font-mono text-base text-ink select-all">{commitment}</p>
          <div>
            <Button type="button" variant="quiet" onClick={() => void handleCopy()}>
              {copied ? copiedLabel : copyLabel}
            </Button>
          </div>
          <span role="status" aria-live="polite" className="sr-only">
            {copied ? copiedLabel : ''}
          </span>
        </div>
      </details>
    </div>
  );
}
