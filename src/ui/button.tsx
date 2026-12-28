import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'quiet';

const baseClasses =
  'inline-flex items-center justify-center rounded-[10px] font-bold transition-colors';

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-turf px-[22px] py-[13px] text-white hover:bg-ink',
  quiet:
    'bg-transparent px-[18px] py-[11px] text-ink shadow-[inset_0_0_0_2px_var(--color-turf)] hover:bg-turf hover:text-white',
};

export function buttonClasses(
  variant: ButtonVariant = 'primary',
  className?: string,
): string {
  return [baseClasses, variantClasses[variant], className]
    .filter(Boolean)
    .join(' ');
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
  return (
    <button
      type={type}
      className={buttonClasses(variant, className)}
      {...props}
    />
  );
}
