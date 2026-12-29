import { useId } from 'react';
import type { StaleValueItem } from '@/app/[locale]/admin/_actions/types';
import { buttonClasses } from '@/ui/button';

export interface AdminStaleBoxProps {
  heading: string;
  body: string;
  latestValues?: readonly StaleValueItem[];
  reloadHref: string;
  reloadLabel: string;
}

export function AdminStaleBox({
  heading,
  body,
  latestValues,
  reloadHref,
  reloadLabel,
}: AdminStaleBoxProps) {
  const headingId = `rr-stale-heading-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <div
      role="region"
      aria-labelledby={headingId}
      className="rounded-[6px] border-2 border-finish bg-surface p-4 text-ink"
    >
      <p id={headingId} className="text-base font-semibold text-finish">
        {heading}
      </p>
      <p className="mt-1 text-sm text-ink">{body}</p>
      {latestValues && latestValues.length > 0 ? (
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 border-t border-rule pt-3 text-sm min-[640px]:grid-cols-2">
          {latestValues.map((item, idx) => (
            <div key={`${item.label}-${idx}`} className="min-w-0">
              <dt className="font-medium text-muted">{item.label}</dt>
              <dd className="break-words font-semibold text-ink tabular-nums">
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="mt-4">
        <a href={reloadHref} className={buttonClasses('quiet')}>
          {reloadLabel}
        </a>
      </div>
    </div>
  );
}
