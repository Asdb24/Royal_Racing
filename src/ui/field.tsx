import type { ReactNode } from 'react';

export function inputClasses(hasError = false): string {
  const base =
    'min-h-[48px] w-full rounded-[6px] border bg-surface px-3.5 py-2.5 text-base text-ink placeholder:text-muted disabled:cursor-not-allowed disabled:bg-mist disabled:text-ink disabled:opacity-100';
  if (hasError) {
    return `${base} border-2 border-finish`;
  }
  return `${base} border-field`;
}

export function fieldDescribedBy(
  id: string,
  opts: { hasHint?: boolean; hasError?: boolean },
): string | undefined {
  const ids: string[] = [];
  if (opts.hasError) ids.push(`${id}-error`);
  if (opts.hasHint) ids.push(`${id}-hint`);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

export interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}

export function Field({
  id,
  label,
  hint,
  error,
  required = false,
  children,
}: FieldProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-base font-medium text-ink">
        {label}
        {required ? (
          <span aria-hidden="true" className="ml-1 text-finish">
            *
          </span>
        ) : null}
      </label>

      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}

      {children}

      {error ? (
        <p
          id={`${id}-error`}
          className="mt-0.5 flex items-start gap-1.5 text-sm font-medium text-finish"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="mt-[0.18em] h-4 w-4 shrink-0 fill-none stroke-current"
            strokeWidth="1.75"
          >
            <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
            <path d="M8 6v4" strokeLinecap="round" />
            <circle cx="8" cy="11.7" r="0.6" className="fill-current stroke-none" />
          </svg>
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
