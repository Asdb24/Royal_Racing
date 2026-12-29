'use client';

import type { MouseEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { buttonClasses, type ButtonVariant } from '@/ui/button';

const DANGER_CLASSES =
  'rr-btn inline-flex min-h-[48px] items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-5 font-medium text-finish transition-[background-color,color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-rail)] hover:bg-finish hover:text-paper motion-safe:active:scale-[0.98] disabled:cursor-not-allowed disabled:border-field disabled:bg-mist disabled:text-muted';

export interface AdminSubmitButtonProps {
  label: string;
  pendingLabel: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  variant?: ButtonVariant | 'danger';
  className?: string;
  /** Sent with the form only when this button is the one pressed. */
  name?: string;
  value?: string;
}

export function AdminSubmitButton({
  label,
  pendingLabel,
  ariaLabel,
  ariaDescribedBy,
  variant = 'primary',
  className,
  name,
  value,
}: AdminSubmitButtonProps) {
  const { pending } = useFormStatus();

  function handleClick(event: MouseEvent<HTMLButtonElement>): void {
    if (pending) {
      event.preventDefault();
    }
  }

  const baseClasses = variant === 'danger' ? DANGER_CLASSES : buttonClasses(variant);
  const classes = [baseClasses, pending ? 'cursor-wait' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={handleClick}
      className={classes}
    >
      {pending ? pendingLabel : label}
    </button>
  );
}
