import { useId, type RefObject } from 'react';

export interface FormErrorItem {
  fieldId?: string;
  message: string;
}

export interface FormErrorSummaryProps {
  title: string;
  errors: readonly FormErrorItem[];
  summaryRef?: RefObject<HTMLDivElement | null>;
}

export function FormErrorSummary({
  title,
  errors,
  summaryRef,
}: FormErrorSummaryProps) {
  const titleId = `rr-err-summary-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  if (errors.length === 0) {
    return null;
  }

  return (
    <div
      ref={summaryRef}
      tabIndex={-1}
      role="alert"
      aria-labelledby={titleId}
      className="rounded-[6px] border-2 border-finish bg-surface p-4 text-ink"
    >
      <p id={titleId} className="flex items-start gap-2 font-semibold text-finish">
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="mt-[0.2em] h-4 w-4 shrink-0 fill-none stroke-current"
          strokeWidth="1.75"
        >
          <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
          <path d="M8 6v4" strokeLinecap="round" />
          <circle cx="8" cy="11.7" r="0.6" className="fill-current stroke-none" />
        </svg>
        <span>{title}</span>
      </p>
      <ul className="mt-2 list-disc pl-5 text-[0.9rem] text-ink">
        {errors.map((err, idx) => (
          <li key={`${err.fieldId ?? 'form'}-${idx}`}>
            {err.fieldId ? (
              <a
                href={`#${err.fieldId}`}
                className="inline-flex min-h-[44px] items-center py-1 underline hover:text-turf"
              >
                {err.message}
              </a>
            ) : (
              <span className="inline-flex min-h-[32px] items-center py-1">
                {err.message}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FormStatusBanner({ message }: { message?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={
        message
          ? 'rounded-[6px] border border-ink bg-surface px-4 py-3 text-[0.9rem] font-medium text-ink'
          : 'sr-only'
      }
    >
      {message ?? ''}
    </div>
  );
}
