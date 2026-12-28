'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { buttonClasses } from '@/ui/button';

export interface OrderPollerProps {
  refreshHref: string;
}

const POLL_INTERVAL_MS = 1_000;
const POLL_TIMEOUT_MS = 30_000;

export function OrderPoller({ refreshHref }: OrderPollerProps) {
  const router = useRouter();
  const t = useTranslations('orders');
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const startedAt = Date.now();
    const interval = window.setInterval(() => {
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        setTimedOut(true);
        window.clearInterval(interval);
        return;
      }
      router.refresh();
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [router]);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-[6px] border-2 p-5 ${
        timedOut ? 'border-finish bg-surface' : 'border-ink bg-surface'
      }`}
    >
      <h2
        className={`text-[1.25rem] font-semibold ${
          timedOut ? 'text-finish' : 'text-ink'
        }`}
      >
        {timedOut ? t('confirmingTimeoutHeading') : t('confirmingHeading')}
      </h2>
      <p className="mt-2 max-w-[65ch] text-base text-muted">
        {timedOut ? t('confirmingTimeoutBody') : t('confirmingBody')}
      </p>
      <div className="mt-4">
        <a href={refreshHref} className={buttonClasses('quiet')}>
          {t('confirmingRefreshLink')}
        </a>
      </div>
    </div>
  );
}
