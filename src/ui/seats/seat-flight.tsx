'use client';

import { BOOKING_LIMIT_BOUNDS } from '@/lib/booking-limits';

function shouldReduceMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (document.documentElement.dataset.motion === 'off') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function launchSeatFlight(seatKeys: readonly string[]): void {
  if (typeof window === 'undefined' || seatKeys.length === 0 || shouldReduceMotion()) return;
  const bar = document.querySelector<HTMLElement>('[data-testid="hold-bar"]');
  const targetRect = bar
    ? bar.getBoundingClientRect()
    : {
        left: window.innerWidth / 2,
        top: window.innerHeight - 60,
        width: 40,
        height: 40,
      };
  const endX = targetRect.left + Math.min(80, targetRect.width * 0.25);
  const endY = targetRect.top + targetRect.height / 2;

  seatKeys.slice(0, BOOKING_LIMIT_BOUNDS.ticketsPerDay.max).forEach((key, index) => {
    const source = document.querySelector<Element>(`[data-seat-key="${key}"]`);
    const rect = source?.getBoundingClientRect();
    const startX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const startY = rect ? rect.top + rect.height / 2 : window.innerHeight * 0.45;

    const chip = document.createElement('div');
    chip.setAttribute('aria-hidden', 'true');
    chip.textContent = key;
    Object.assign(chip.style, {
      position: 'fixed',
      left: `${startX - 18}px`,
      top: `${startY - 14}px`,
      width: '36px',
      height: '28px',
      borderRadius: '6px',
      background: 'var(--color-ink)',
      color: 'var(--color-paper)',
      fontSize: '12px',
      fontWeight: '600',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      pointerEvents: 'none',
      zIndex: '60',
    });
    document.body.appendChild(chip);

    const dx = endX - startX;
    const dy = endY - startY;
    const anim = chip.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 0.95 },
        { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 36}px) scale(1.08)`, opacity: 0.95 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.55)`, opacity: 0 },
      ],
      {
        duration: 480,
        delay: index * 45,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      },
    );
    anim.finished
      .catch(() => undefined)
      .finally(() => chip.remove());
  });
}
