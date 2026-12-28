'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { clampScrollSceneHeight, computeScrollProgress } from './motion-math';
import { useMotionReduced } from './motion-pref';
import { observeElement } from './shared-observer';

export interface ScrollSceneProps {
  heightVh?: number;
  label: string;
  onProgress?: (progress: number) => void;
  className?: string;
  children: ReactNode;
}

export function ScrollScene({
  heightVh = 220,
  label,
  onProgress,
  className,
  children,
}: ScrollSceneProps) {
  const reduced = useMotionReduced();
  const rootRef = useRef<HTMLElement>(null);
  const progressRef = useRef(0);
  const onProgressRef = useRef(onProgress);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || reduced) return;
    return observeElement(el, (entry) => setInView(entry.isIntersecting), '120px 0px', 0);
  }, [reduced]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || reduced || !inView) return;

    let rafId = 0;
    let sceneTop = 0;
    let sceneHeight = 0;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      sceneTop = rect.top + window.scrollY;
      sceneHeight = rect.height;
    };

    const sync = () => {
      rafId = 0;
      const next = computeScrollProgress(sceneTop - window.scrollY, sceneHeight, window.innerHeight);
      if (Math.abs(next - progressRef.current) > 0.001) {
        progressRef.current = next;
        onProgressRef.current?.(next);
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(sync);
    };
    const onResize = () => {
      measure();
      onScroll();
    };

    measure();
    sync();
    const ro = new ResizeObserver(onResize);
    ro.observe(el);
    ro.observe(document.body);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [reduced, inView]);

  const clampedVh = clampScrollSceneHeight(heightVh);
  const style = {
    '--rr-scene-height': `${clampedVh}vh`,
    '--rr-progress': '0',
  } as CSSProperties;

  return (
    <section
      ref={rootRef}
      aria-label={label}
      style={style}
      data-rr-scene="1"
      className={className ? `rr-scroll-scene ${className}` : 'rr-scroll-scene'}
    >
      <div className="rr-scroll-scene-sticky">{children}</div>
    </section>
  );
}
