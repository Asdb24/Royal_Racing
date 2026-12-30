'use client';

export interface ScheduleSoldWarningProps {
  title: string;
  body: string;
  checkboxLabel: string;
  defaultChecked: boolean;
  error?: string;
}

export function ScheduleSoldWarning({
  title,
  body,
  checkboxLabel,
  defaultChecked,
  error,
}: ScheduleSoldWarningProps) {
  const describedBy = error
    ? 'schedule-ack-sold-error schedule-sold-warning-title schedule-sold-warning-body'
    : 'schedule-sold-warning-title schedule-sold-warning-body';

  return (
    <div className="space-y-2 border-l-4 border-finish bg-mist px-4 py-3">
      <p id="schedule-sold-warning-title" className="text-base font-semibold text-finish">
        {title}
      </p>
      <p id="schedule-sold-warning-body" className="text-base text-ink">
        {body}
      </p>
      <label
        htmlFor="schedule-ack-sold"
        className="flex min-h-[44px] cursor-pointer items-center gap-3 text-base font-medium text-ink"
      >
        <input
          id="schedule-ack-sold"
          type="checkbox"
          name="acknowledgeSoldTickets"
          value="1"
          defaultChecked={defaultChecked}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={describedBy}
          className="h-5 w-5 shrink-0 accent-finish"
        />
        <span>{checkboxLabel}</span>
      </label>
      {error ? (
        <p
          id="schedule-ack-sold-error"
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
