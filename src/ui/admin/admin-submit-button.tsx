'use client';

import type { ButtonVariant } from '@/ui/button';
import { SubmitButton } from '@/ui/submit-button';

export interface AdminSubmitButtonProps {
  label: string;
  pendingLabel: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  variant?: ButtonVariant | 'danger';
  className?: string;
  pending?: boolean;
  disabled?: boolean;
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
  pending,
  disabled,
  name,
  value,
}: AdminSubmitButtonProps) {
  return (
    <SubmitButton
      variant={variant}
      pending={pending}
      pendingLabel={pendingLabel}
      disabled={disabled}
      name={name}
      value={value}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      className={className}
    >
      {label}
    </SubmitButton>
  );
}
