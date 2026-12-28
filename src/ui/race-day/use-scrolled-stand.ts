import { useEffect, useState } from 'react';
import type { StandCode } from '@/ui/course';
import { useMotionReduced } from '@/ui/motion/motion-pref';

/** The stand whose row sits nearest the middle of the screen while the visitor scrolls the list. */
export function useScrolledStand(visibleStands: readonly StandCode[]): StandCode | null {
  const reduced = useMotionReduced();
  const [scrolled, setScrolled] = useState<StandCode | null>(null);
  const codes = visibleStands.join();

  useEffect(() => {
    if (reduced) return;
    const ratios = new Map<StandCode, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          ratios.set((entry.target as HTMLElement).dataset.standCode as StandCode, entry.intersectionRatio);
        }
        let best: StandCode | null = null;
        let bestRatio = 0;
        for (const [code, ratio] of ratios) {
          if (ratio > bestRatio) [best, bestRatio] = [code, ratio];
        }
        setScrolled(best);
      },
      { rootMargin: '-28% 0px -32% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const code of codes.split(',')) {
      const row = document.getElementById(`stand-${code}`);
      if (row) observer.observe(row);
    }
    return () => observer.disconnect();
  }, [codes, reduced]);

  return reduced ? null : scrolled;
}
