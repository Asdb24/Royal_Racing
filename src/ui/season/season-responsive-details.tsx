'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const RESPONSIVE_DETAILS_CSS = `
.rr-season-details > summary {
  list-style: none;
}
.rr-season-details > summary::-webkit-details-marker {
  display: none;
}
.rr-season-details > summary::after {
  content: '+';
  margin-left: auto;
  font-weight: 600;
  font-size: 1.25rem;
  line-height: 1;
}
.rr-season-details[open] > summary::after {
  content: '−';
}
@media (min-width: 1024px) {
  .rr-season-details > summary {
    display: none;
  }
  .rr-season-details::details-content {
    display: block;
    content-visibility: visible;
  }
}
`;

export function SeasonResponsiveDetails({
  summaryLabel,
  children,
  className,
}: {
  summaryLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      if (detailsRef.current && mq.matches) {
        detailsRef.current.open = true;
      }
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return (
    <>
      <style href="rr-season-details" precedence="default">
        {RESPONSIVE_DETAILS_CSS}
      </style>
      <details
        ref={detailsRef}
        className={className ? `rr-season-details ${className}` : 'rr-season-details'}
      >
        <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[6px] border border-field bg-surface px-4 py-2 text-base font-medium text-ink hover:bg-mist">
          <span>{summaryLabel}</span>
        </summary>
        {children}
      </details>
    </>
  );
}
