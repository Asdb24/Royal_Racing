'use client';

import { useState } from 'react';
import { fieldDescribedBy, inputClasses } from '@/ui/field';

export interface PasswordInputProps {
  id: string;
  name: string;
  autoComplete: 'current-password' | 'new-password';
  hasHint?: boolean;
  hasError?: boolean;
  showLabel: string;
  hideLabel: string;
  showAriaLabel: string;
  hideAriaLabel: string;
}

export function PasswordInput({
  id,
  name,
  autoComplete,
  hasHint = false,
  hasError = false,
  showLabel,
  hideLabel,
  showAriaLabel,
  hideAriaLabel,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState('');

  return (
    <div className="flex flex-wrap items-stretch gap-2 min-[420px]:flex-nowrap">
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={fieldDescribedBy(id, { hasHint, hasError })}
        required
        className={`${inputClasses(hasError)} min-w-0 flex-1`}
      />
      <button
        type="button"
        aria-label={visible ? hideAriaLabel : showAriaLabel}
        onClick={() => setVisible((prev) => !prev)}
        className="inline-flex min-h-[48px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-ink bg-surface px-3.5 text-sm font-medium whitespace-nowrap text-ink hover:bg-mist"
      >
        {visible ? hideLabel : showLabel}
      </button>
    </div>
  );
}
