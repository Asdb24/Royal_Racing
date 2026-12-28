import type { CSSProperties, ReactNode } from 'react';
import { clampParallaxOffset } from './motion-math';

export interface ParallaxProps {
  offset?: number;
  className?: string;
  children: ReactNode;
}

export function Parallax({ offset = 24, className, children }: ParallaxProps) {
  const clamped = clampParallaxOffset(offset);
  const style = { '--rr-parallax-offset': `${clamped}px` } as CSSProperties;
  const classes = className ? `rr-parallax ${className}` : 'rr-parallax';

  return (
    <div className={classes} style={style} data-rr-parallax="1">
      {children}
    </div>
  );
}
