'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/ui/button';

export interface CatalogErrorProps {
  reset: () => void;
}

export function CatalogError({ reset }: CatalogErrorProps) {
  const t = useTranslations('common.states');

  return (
    <div className="mx-auto w-[min(1240px,100%-36px)] py-16 min-[900px]:w-[min(1240px,100%-48px)]">
      <div role="alert" className="rr-prose border-t-[4px] border-ink bg-mist px-6 py-8">
        <h1 tabIndex={-1} className="text-[1.8rem] font-semibold text-ink">
          {t('loadErrorTitle')}
        </h1>
        <p className="mt-3 text-muted">{t('loadErrorBody')}</p>
        <div className="mt-6">
          <Button type="button" variant="primary" onClick={reset}>
            {t('retry')}
          </Button>
        </div>
      </div>
    </div>
  );
}
