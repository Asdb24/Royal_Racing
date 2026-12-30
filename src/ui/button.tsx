import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'quiet';

export function buttonClasses(variant: ButtonVariant = 'primary'): string {
  const base =
    'rr-btn inline-flex items-center justify-center rounded-[6px] border py-2 text-center font-medium transition-[background-color,color,border-color,transform] duration-[var(--motion-fast)] ease-[var(--ease-rail)] motion-safe:active:scale-[0.98] disabled:cursor-not-allowed disabled:border-field disabled:bg-mist disabled:text-muted aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:border-field aria-disabled:bg-mist aria-disabled:text-ink';

  if (variant === 'quiet') {
    return `${base} min-h-[44px] border-ink bg-transparent px-5 text-ink hover:bg-mist`;
  }

  return `${base} min-h-[52px] border-ink bg-ink px-7 text-paper hover:bg-turf`;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button({
  variant = 'primary',
  type = 'button',
  className,
  ...props
}: ButtonProps) {
  const classes = className
    ? `${buttonClasses(variant)} ${className}`
    : buttonClasses(variant);

  return <button type={type} className={classes} {...props} />;
}
