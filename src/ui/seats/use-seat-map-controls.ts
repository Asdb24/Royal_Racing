'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
} from 'react';

const MOBILE_QUERY = '(max-width: 699px)';
const SWIPE_THRESHOLD_PX = 48;

export function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(MOBILE_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return isMobile;
}

export function useKeyboardHint() {
  const [showHint, setShowHint] = useState(false);
  const lastInputWasKeyboardRef = useRef(false);

  useEffect(() => {
    const onWindowKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Tab' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        lastInputWasKeyboardRef.current = true;
      }
    };
    const onWindowPointer = () => {
      lastInputWasKeyboardRef.current = false;
      setShowHint(false);
    };
    window.addEventListener('keydown', onWindowKey, true);
    window.addEventListener('pointerdown', onWindowPointer, true);
    return () => {
      window.removeEventListener('keydown', onWindowKey, true);
      window.removeEventListener('pointerdown', onWindowPointer, true);
    };
  }, []);

  const revealFromKeyboard = useCallback(() => {
    lastInputWasKeyboardRef.current = true;
    setShowHint(true);
  }, []);

  const handleMapFocus = useCallback((event: FocusEvent<SVGSVGElement>) => {
    const el = event.target as Element | null;
    if (!el?.closest('[data-seat-key]')) return;
    if (lastInputWasKeyboardRef.current || el.matches(':focus-visible')) {
      setShowHint(true);
    }
  }, []);

  const hideHint = useCallback(() => {
    lastInputWasKeyboardRef.current = false;
    setShowHint(false);
  }, []);

  return { showHint, revealFromKeyboard, handleMapFocus, hideHint };
}

export function useBlockSwipe(enabled: boolean, onStep: (dir: -1 | 1) => void) {
  const startRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const didSwipeRef = useRef(false);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      didSwipeRef.current = false;
      if (!enabled || !event.isPrimary) return;
      startRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    [enabled],
  );

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const start = startRef.current;
      startRef.current = null;
      if (!enabled || !start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.2) {
        didSwipeRef.current = true;
        onStep(dx < 0 ? 1 : -1);
      }
    },
    [enabled, onStep],
  );

  const onPointerCancel = useCallback(() => {
    startRef.current = null;
  }, []);

  const consumeSwipeFlag = useCallback(() => {
    const wasSwipe = didSwipeRef.current;
    didSwipeRef.current = false;
    return wasSwipe;
  }, []);

  return { onPointerDown, onPointerUp, onPointerCancel, consumeSwipeFlag };
}
