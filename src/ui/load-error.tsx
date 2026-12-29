'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/ui/button';

/** What an `error.tsx` receives. `retry` asks the server again; `reset` would only redraw the same failure. */
export interface LoadErrorProps {
  retry: () => void;
}

export function LoadError({ retry }: LoadErrorProps) {
  const t = useTranslations('loadError');

  return (
    <div className="mx-auto w-[min(1240px,100%-36px)] py-14 min-[900px]:w-[min(1240px,100%-48px)]">
      {/* The page's own title may be what failed to load. */}
      <title>{`${t('title')} | Royal Racing`}</title>
      <div role="alert" className="rr-prose border-t-[4px] border-ink bg-mist px-6 py-8">
        <h1 className="text-[1.8rem] font-semibold text-ink">{t('title')}</h1>
        <p className="mt-3 text-muted">{t('body')}</p>
        <div className="mt-6">
          <Button type="button" variant="primary" onClick={() => retry()}>
            {t('retry')}
          </Button>
        </div>
      </div>
    </div>
  );
}
