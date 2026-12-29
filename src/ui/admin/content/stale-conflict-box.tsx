import { useTranslations } from 'next-intl';
import type { StaleValueItem } from '@/app/[locale]/admin/_actions/types';
import { buttonClasses } from '@/ui/button';

export function StaleConflictBox({
  latestValues,
  reloadHref,
}: {
  latestValues?: readonly StaleValueItem[];
  reloadHref: string;
}) {
  const t = useTranslations('admin.content');
  const tShared = useTranslations('admin.shared');

  return (
    <div
      role="region"
      aria-labelledby="stale-conflict-heading"
      className="flex min-w-0 flex-col gap-4 rounded-[6px] border-2 border-finish bg-surface p-5"
    >
      <h2 id="stale-conflict-heading" tabIndex={-1} className="text-[1.15rem] font-semibold text-finish focus-visible:outline-[3px] focus-visible:outline-ink">
        {t('staleHeading')}
      </h2>
      <p className="rr-prose text-base text-ink">{t('staleBody')}</p>
      {latestValues && latestValues.length > 0 ? (
        <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-2 border-t border-rule pt-3 text-base min-[768px]:grid-cols-2">
          {latestValues.map((item) => (
            <div key={item.label} className="flex min-w-0 flex-wrap gap-2">
              <dt className="min-w-0 font-semibold text-ink">{item.label}:</dt>
              <dd className="min-w-0 break-words [overflow-wrap:anywhere] text-muted" dir="auto">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div>
        <a href={reloadHref} className={buttonClasses('quiet')}>
          {tShared('reloadPage')}
        </a>
      </div>
    </div>
  );
}
