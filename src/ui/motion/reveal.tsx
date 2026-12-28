import type { ElementType, ReactNode } from 'react';

export type RevealVariant = 'rise' | 'draw' | 'settle';

export interface RevealProps {
  variant?: RevealVariant;
  stagger?: boolean;
  as?: ElementType;
  immediate?: boolean;
  id?: string;
  className?: string;
  'aria-labelledby'?: string;
  children: ReactNode;
}

export function Reveal({
  variant = 'rise',
  stagger = false,
  as = 'div',
  immediate = false,
  id,
  className,
  'aria-labelledby': ariaLabelledBy,
  children,
}: RevealProps) {
  const Tag = as;
  const classes = className ? `rr-reveal ${className}` : 'rr-reveal';

  return (
    <Tag
      id={id}
      aria-labelledby={ariaLabelledBy}
      className={classes}
      data-rr-reveal={immediate ? undefined : variant}
      data-rr-stagger={stagger && !immediate ? '1' : undefined}
    >
      {children}
    </Tag>
  );
}
