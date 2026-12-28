'use client';

import { useEffect, useRef, useState } from 'react';
import { useMotionReduced } from '@/ui/motion/motion-pref';
import { consumePageScroll } from '@/ui/scroll-memory';

function hasOpenOverlay(header: HTMLElement): boolean {
  if (header.querySelector('details[open]')) return true;
  try {
    if (header.querySelector(':popover-open')) return true;
  } catch {
    // Older browsers without :popover-open selector support
  }
  return false;
}

function hasKeyboardFocus(header: HTMLElement): boolean {
  try {
    return Boolean(header.querySelector(':focus-visible'));
  } catch {
    return header.contains(document.activeElement);
  }
}

export function StickyHeader({ children }: { children: React.ReactNode }) {
  const headerRef = useRef<HTMLElement>(null);
  const heightRef = useRef(84);
  const lastYRef = useRef(0);
  const accumRef = useRef(0);
  const hiddenRef = useRef(false);
  const scrolledRef = useRef(false);
  const reduced = useMotionReduced();
  const [hidden, setHidden] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    const updateOffset = () => {
      const h = Math.ceil(header.getBoundingClientRect().height);
      heightRef.current = h;
      document.documentElement.style.setProperty('--rr-header-offset', `${h + 12}px`);
    };

    updateOffset();
    const ro = new ResizeObserver(updateOffset);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    lastYRef.current = window.scrollY;
    accumRef.current = 0;
    let rafId = 0;

    const applyHidden = (next: boolean) => {
      if (hiddenRef.current === next) return;
      hiddenRef.current = next;
      setHidden(next);
    };

    const sync = () => {
      rafId = 0;
      const y = window.scrollY;
      const delta = consumePageScroll() ? 0 : y - lastYRef.current;
      lastYRef.current = y;

      const nextScrolled = y > 4;
      if (scrolledRef.current !== nextScrolled) {
        scrolledRef.current = nextScrolled;
        setScrolled(nextScrolled);
      }

      if (reduced || y <= 16 || hasKeyboardFocus(header) || hasOpenOverlay(header)) {
        accumRef.current = 0;
        applyHidden(false);
        return;
      }

      if (delta !== 0) {
        if ((delta > 0 && accumRef.current < 0) || (delta < 0 && accumRef.current > 0)) {
          accumRef.current = 0;
        }
        accumRef.current += delta;
      }

      if (y > heightRef.current + 32 && accumRef.current >= 36) {
        applyHidden(true);
      } else if (accumRef.current <= -16) {
        applyHidden(false);
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };

    const onFocusIn = () => applyHidden(false);

    window.addEventListener('scroll', onScroll, { passive: true });
    header.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('scroll', onScroll);
      header.removeEventListener('focusin', onFocusIn);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [reduced]);

  const effectiveHidden = reduced ? false : hidden;

  return (
    <header
      ref={headerRef}
      data-hidden={effectiveHidden ? 'true' : 'false'}
      data-scrolled={scrolled ? 'true' : 'false'}
      className="rr-site-header border-b border-rule text-ink"
    >
      {children}
    </header>
  );
}
