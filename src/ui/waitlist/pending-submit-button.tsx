'use client';

import { SubmitButton } from '@/ui/submit-button';

export interface PendingSubmitButtonProps {
  label: string;
  pendingLabel: string;
  variant?: 'primary' | 'quiet';
}

export function PendingSubmitButton({
  label,
  pendingLabel,
  variant = 'primary',
}: PendingSubmitButtonProps) {
  return (
    <SubmitButton variant={variant} pendingLabel={pendingLabel}>
      {label}
    </SubmitButton>
  );
}
