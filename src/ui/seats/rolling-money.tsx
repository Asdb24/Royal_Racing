'use client';

import { useEffect, useRef, useState } from 'react';
import { formatMoneyMinor } from './format-money';
import shared from './shared.module.css';
import type { CurrencyCode, SeatLocale } from './types';

function shouldReduceMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (document.documentElement.dataset.motion === 'off') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface RollingMoneyProps {
  valueMinor: number;
  currency: CurrencyCode;
  locale: SeatLocale;
  className?: string;
}

export function RollingMoney({ valueMinor, currency, locale, className }: RollingMoneyProps) {
  const safeTarget = Number.isFinite(valueMinor) && valueMinor > 0 ? Math.round(valueMinor) : 0;
  const [displayValue, setDisplayValue] = useState(safeTarget);
  const currentRef = useRef(safeTarget);

  useEffect(() => {
    const from = currentRef.current;
    if (from === safeTarget) return;
    if (shouldReduceMotion()) {
      currentRef.current = safeTarget;
      const t = window.setTimeout(() => setDisplayValue(safeTarget), 0);
      return () => window.clearTimeout(t);
    }

    const durationMs = 280;
    let rafId = 0;
    let startTime: number | null = null;
    const step = (now: number) => {
      if (startTime === null) startTime = now;
      const progress = Math.max(0, Math.min(1, (now - startTime) / durationMs));
      const eased = 1 - (1 - progress) ** 3;
      const next = Math.round(from + (safeTarget - from) * eased);
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = safeTarget;
        setDisplayValue(safeTarget);
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [safeTarget]);

  const finalText = formatMoneyMinor(safeTarget, currency, locale);
  const visualText = formatMoneyMinor(displayValue, currency, locale);

  return (
    <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>
      <span className={shared.srOnly}>{finalText}</span>
      <span aria-hidden="true">{visualText}</span>
    </span>
  );
}
