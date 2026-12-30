'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';

export interface FormErrorItem {
  fieldId?: string;
  fieldLabel?: string;
  message: string;
}

export interface FormErrorSummaryProps {
  title: string;
  errors: readonly FormErrorItem[];
  summaryRef?: RefObject<HTMLDivElement | null>;
  fieldLabels?: Readonly<Record<string, string>>;
}

export interface FormStatusBannerProps {
  message?: string;
  /** Tells two equal messages in a row apart, so the second one is announced too. */
  attemptId?: number;
  bannerRef?: RefObject<HTMLDivElement | null>;
}

const SUBSCRIBE_NOOP = () => () => {};
const GET_CLIENT_MOUNTED = () => true;
const GET_SERVER_MOUNTED = () => false;

function readDomLabel(fieldId: string): string | null {
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(fieldId)
      : fieldId.replace(/(["\\])/g, '\\$1');
  const labelEl = document.querySelector(`label[for="${escaped}"]`);
  if (!labelEl) return null;
  const clone = labelEl.cloneNode(true);
  if (clone instanceof Element) {
    for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
      hidden.remove();
    }
  }
  const text = clone.textContent?.trim().replace(/\*+\s*$/, '').trim() ?? '';
  return text.length > 0 ? text : null;
}

function formatErrorMessage(message: string, label: string | undefined): string {
  if (!label) return message;
  if (message.startsWith(`${label}:`)) return message;
  return `${label}: ${message}`;
}

function focusElement(target: HTMLElement | null): void {
  if (!target) return;
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'nearest' });
  }
  target.focus();
}

export function FormErrorSummary({
  title,
  errors,
  summaryRef,
  fieldLabels,
}: FormErrorSummaryProps) {
  const titleId = `rr-err-summary-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const mounted = useSyncExternalStore(
    SUBSCRIBE_NOOP,
    GET_CLIENT_MOUNTED,
    GET_SERVER_MOUNTED,
  );
  const [domLabels, setDomLabels] = useState<Record<string, string>>({});

  useEffect(() => {
    if (errors.length === 0) return;
    const discovered: Record<string, string> = {};
    let hasNew = false;
    for (const err of errors) {
      if (!err.fieldId) continue;
      if (err.fieldLabel || fieldLabels?.[err.fieldId] || domLabels[err.fieldId]) continue;
      const found = readDomLabel(err.fieldId);
      if (found) {
        discovered[err.fieldId] = found;
        hasNew = true;
      }
    }
    if (!hasNew) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setDomLabels((prev) => ({ ...prev, ...discovered }));
    });
    return () => {
      cancelled = true;
    };
  }, [errors, fieldLabels, domLabels]);

  const hasErrors = errors.length > 0;
  const listId = `${titleId}-list`;
  const silenceLive =
    mounted &&
    summaryRef !== undefined &&
    hasErrors &&
    errors.every((err) => !err.fieldId);

  return (
    <div
      ref={summaryRef}
      data-rr-form-error-summary=""
      tabIndex={-1}
      role="alert"
      aria-live={silenceLive ? 'off' : 'assertive'}
      aria-atomic="true"
      aria-labelledby={hasErrors ? titleId : undefined}
      aria-describedby={hasErrors ? listId : undefined}
      className={
        hasErrors
          ? 'rounded-[6px] border-2 border-finish bg-surface p-4 text-ink'
          : 'sr-only'
      }
    >
      {hasErrors ? (
        <>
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
          <ul id={listId} className="mt-2 list-disc pl-5 text-sm text-ink">
            {errors.map((err, idx) => {
              const label = err.fieldId
                ? (err.fieldLabel ?? fieldLabels?.[err.fieldId] ?? domLabels[err.fieldId])
                : undefined;
              const text = formatErrorMessage(err.message, label);
              return (
                <li key={`${err.fieldId ?? 'form'}-${idx}`}>
                  {err.fieldId ? (
                    <a
                      href={`#${err.fieldId}`}
                      className="inline-flex min-h-[44px] items-center py-1 underline hover:text-turf"
                    >
                      {text}
                    </a>
                  ) : (
                    <span className="inline-flex min-h-[32px] items-center py-1">
                      {err.message}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export function FormStatusBanner({ message, attemptId = 0, bannerRef }: FormStatusBannerProps) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const mounted = useSyncExternalStore(
    SUBSCRIBE_NOOP,
    GET_CLIENT_MOUNTED,
    GET_SERVER_MOUNTED,
  );
  const [initial] = useState({ message, attemptId });

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      localRef.current = node;
      if (bannerRef) {
        bannerRef.current = node;
      }
    },
    [bannerRef],
  );

  const isNew = message !== initial.message || attemptId !== initial.attemptId;
  const silenceLive = mounted && Boolean(message) && isNew;

  useEffect(() => {
    if (!silenceLive) return;
    focusElement(localRef.current);
  }, [silenceLive, message, attemptId]);

  return (
    <div
      ref={setRef}
      data-rr-form-status=""
      tabIndex={-1}
      role="status"
      aria-live={silenceLive ? 'off' : 'polite'}
      aria-atomic="true"
      className={
        message
          ? 'rounded-[6px] border border-ink bg-surface px-4 py-3 text-sm font-medium text-ink focus-visible:outline-[3px] focus-visible:outline-ink'
          : 'sr-only'
      }
    >
      {message ?? ''}
    </div>
  );
}
