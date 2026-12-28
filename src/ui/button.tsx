import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'quiet';

export function buttonClasses(variant: ButtonVariant = 'primary'): string {
  const base =
    'inline-flex min-h-[44px] items-center justify-center rounded-[10px] font-bold transition-colors';

  if (variant === 'quiet') {
    return `${base} border-2 border-ink bg-transparent px-[18px] py-[10px] text-ink hover:bg-ink hover:text-white`;
  }

  return `${base} bg-ink px-[22px] py-[11px] text-white hover:bg-pick hover:text-ink`;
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
