'use client';

import { useEffect, useState } from 'react';

const STORAGE_KEY = 'rr_logo_drawn';

export function LogoRail() {
  const [animate, setAnimate] = useState(false);

  useEffect(() => {
    const reduced =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion === 'off';
    if (reduced) {
      return;
    }

    try {
      if (window.sessionStorage.getItem(STORAGE_KEY) === '1') {
        return;
      }
      window.sessionStorage.setItem(STORAGE_KEY, '1');
    } catch {
      return;
    }

    const frame = window.requestAnimationFrame(() => setAnimate(true));
    return () => window.cancelAnimationFrame(frame);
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
      className={animate ? 'rr-rail-draw-logo' : undefined}
    />
  );
}
