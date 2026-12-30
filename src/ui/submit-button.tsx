'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type FormEventHandler,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useFormStatus } from 'react-dom';
import { buttonClasses, type ButtonVariant } from '@/ui/button';

export const DANGER_BUTTON_CLASSES =
  "rr-btn inline-flex min-h-[48px] items-center justify-center rounded-[6px] border-2 border-finish bg-surface px-5 font-medium text-finish transition-[background-color,color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-rail)] [&:not(:disabled):not([aria-disabled='true'])]:hover:bg-finish [&:not(:disabled):not([aria-disabled='true'])]:hover:text-paper [&:not(:disabled):not([aria-disabled='true'])]:motion-safe:active:scale-[0.98] disabled:cursor-not-allowed disabled:border-field disabled:bg-mist disabled:text-muted [&[aria-disabled='true']:not([aria-busy='true'])]:cursor-not-allowed aria-busy:cursor-wait aria-disabled:border-dashed aria-disabled:border-field aria-disabled:bg-mist aria-disabled:text-ink";

export type SubmitButtonVariant = ButtonVariant | 'danger' | 'unstyled';

function resolveVariantClasses(variant: SubmitButtonVariant): string {
  if (variant === 'unstyled') return '';
  if (variant === 'danger') return DANGER_BUTTON_CLASSES;
  return buttonClasses(variant);
}

export function guardFormSubmit(
  pending: boolean,
  next?: FormEventHandler<HTMLFormElement>,
): FormEventHandler<HTMLFormElement> {
  return (event) => {
    if (pending) {
      event.preventDefault();
      return;
    }
    next?.(event);
  };
}

export interface SubmitButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'disabled'> {
  variant?: SubmitButtonVariant;
  pending?: boolean;
  pendingLabel?: ReactNode;
  disabled?: boolean;
}

export function SubmitButton({
  variant = 'primary',
  pending,
  pendingLabel,
  disabled = false,
  className,
  onClick,
  children,
  ...props
}: SubmitButtonProps) {
  const { pending: formPending } = useFormStatus();
  const isPending = pending ?? formPending;
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const pendingRef = useRef(isPending);

  useLayoutEffect(() => {
    pendingRef.current = isPending;
  }, [isPending]);

  useEffect(() => {
    const form = buttonRef.current?.form;
    if (!form) return;
    const handleNativeSubmit = (event: SubmitEvent): void => {
      if (!pendingRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    form.addEventListener('submit', handleNativeSubmit);
    return () => {
      form.removeEventListener('submit', handleNativeSubmit);
    };
  }, []);

  function handleClick(event: MouseEvent<HTMLButtonElement>): void {
    if (isPending || disabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  }

  const classes = [
    resolveVariantClasses(variant),
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      ref={buttonRef}
      type="submit"
      disabled={disabled || undefined}
      aria-disabled={!disabled && isPending ? true : undefined}
      aria-busy={isPending || undefined}
      onClick={handleClick}
      className={classes || undefined}
      {...props}
    >
      {isPending && pendingLabel !== undefined ? pendingLabel : children}
    </button>
  );
}

export interface PendingButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'disabled'> {
  variant?: SubmitButtonVariant;
  pending: boolean;
  pendingLabel?: ReactNode;
  disabled?: boolean;
}

export function PendingButton({
  variant = 'quiet',
  pending,
  pendingLabel,
  disabled = false,
  className,
  onClick,
  children,
  ...props
}: PendingButtonProps) {
  function handleClick(event: MouseEvent<HTMLButtonElement>): void {
    if (pending || disabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  }

  const classes = [
    resolveVariantClasses(variant),
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      disabled={disabled || undefined}
      aria-disabled={!disabled && pending ? true : undefined}
      aria-busy={pending || undefined}
      onClick={handleClick}
      className={classes || undefined}
      {...props}
    >
      {pending && pendingLabel !== undefined ? pendingLabel : children}
    </button>
  );
}
