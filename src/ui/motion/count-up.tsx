'use client';

import { useEffect, useRef } from 'react';
import type { Locale } from '@/i18n/routing';
import { formatCountUpValue } from './motion-math';
import { useMotionReduced } from './motion-pref';
import { observeElement } from './shared-observer';

export interface CountUpProps {
  value: number;
  locale: Locale;
  format?: 'number' | 'year';
  prefix?: string;
  suffix?: string;
  durationMs?: number;
  className?: string;
}

export function CountUp({
  value,
  locale,
  format = 'number',
  prefix = '',
  suffix = '',
  durationMs = 400,
  className,
}: CountUpProps) {
  const reduced = useMotionReduced();
  const ref = useRef<HTMLSpanElement>(null);
  const doneRef = useRef(false);
  const finalText = formatCountUpValue(value, locale, format, prefix, suffix);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced || doneRef.current) {
      el.textContent = finalText;
      return;
    }

    let rafId = 0;
    const run = () => {
      doneRef.current = true;
      const from = format === 'year' ? Math.max(0, value - 60) : 0;
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / durationMs);
        const eased = 1 - (1 - t) ** 3;
        el.textContent = formatCountUpValue(from + (value - from) * eased, locale, format, prefix, suffix);
        if (t < 1) rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };

    const stop = observeElement(el, (entry) => {
      if (entry.isIntersecting) {
        stop();
        run();
      }
    });

    return () => {
      stop();
      if (rafId) cancelAnimationFrame(rafId);
      el.textContent = finalText;
    };
  }, [value, locale, format, prefix, suffix, durationMs, reduced, finalText]);

  return (
    <span className={className ? `tabular-nums ${className}` : 'tabular-nums'}>
      <span className="sr-only">{finalText}</span>
      <span ref={ref} aria-hidden="true">
        {finalText}
      </span>
    </span>
  );
}
