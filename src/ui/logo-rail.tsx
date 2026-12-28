'use client';

import { useEffect } from 'react';

function finishLogoDraw(): void {
  delete document.documentElement.dataset.logoDraw;
}

export function LogoRail() {
  useEffect(() => {
    return () => finishLogoDraw();
  }, []);

  return (
    <rect
      x="7.4"
      y="8.4"
      width="31.2"
      height="11.2"
      rx="5.6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      pathLength={1}
      onAnimationEnd={finishLogoDraw}
      className="rr-logo-rail"
    />
  );
}
