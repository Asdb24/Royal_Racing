import type { ReactNode } from 'react';

export function CollapsiblePanel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="rr-collapsible rounded-[6px] border border-field bg-surface">
      <summary className="flex min-h-[44px] w-full cursor-pointer list-none items-center justify-between gap-3 rounded-[5px] px-4 py-2 text-base font-semibold text-ink hover:bg-mist [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          className="rr-collapsible-chevron shrink-0"
        >
          <path
            d="M5 7.5L10 12.5L15 7.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </summary>
      <div className="border-t border-rule px-4 py-3">{children}</div>
    </details>
  );
}
