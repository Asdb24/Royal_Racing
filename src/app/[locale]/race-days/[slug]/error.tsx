'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/ui/button';

export default function RaceDayError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('common.states');

  return (
    <div className="mx-auto w-[min(1240px,100%-36px)] py-14 min-[900px]:w-[min(1240px,100%-48px)]">
      <div className="border-t-[4px] border-ink bg-mist px-6 py-8">
        <h1 className="text-[1.8rem] font-semibold text-ink">{t('loadErrorTitle')}</h1>
        <p className="rr-prose mt-3 text-muted">{t('loadErrorBody')}</p>
        <div className="mt-6">
          <Button type="button" variant="primary" onClick={() => reset()}>
            {t('retry')}
          </Button>
        </div>
      </div>
    </div>
  );
}
