'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
} from 'react';
import { SEAT_LAYOUT } from './geometry';
import type { SeatItem } from './types';

const MOBILE_QUERY = '(max-width: 699px)';
const SWIPE_THRESHOLD_PX = 48;

export function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    const timer = window.setTimeout(update, 0);
    mq.addEventListener('change', update);
    return () => {
      window.clearTimeout(timer);
      mq.removeEventListener('change', update);
    };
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

function getSeatKeyFromDomTarget(target: EventTarget | null): string | null {
  return (target as Element | null)?.closest('[data-seat-key]')?.getAttribute('data-seat-key') ?? null;
}

export function useSeatRowHighlight(
  validSeats: readonly SeatItem[],
  selectedIds: ReadonlySet<number | string>,
) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  // React drops events while a page transition starts, and before the page has loaded.
  // Listening to the browser itself keeps the lit row in step with the focused seat.
  useEffect(() => {
    const followFocus = () => {
      const key = getSeatKeyFromDomTarget(document.activeElement);
      if (key) setFocusedKey(key);
    };
    const timer = window.setTimeout(followFocus, 0);
    document.addEventListener('focusin', followFocus);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('focusin', followFocus);
    };
  }, []);

  const onPointerMove = useCallback((event: PointerEvent<SVGSVGElement>) => {
    const key = getSeatKeyFromDomTarget(event.target);
    setHoveredKey((prev) => (prev === key ? prev : key));
  }, []);
  const onBlur = useCallback((event: FocusEvent<SVGSVGElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedKey(null);
  }, []);
  const highlightedRows = useMemo(() => {
    const rows = new Set<string>();
    const hPos = hoveredKey ? SEAT_LAYOUT.byKey.get(hoveredKey) : undefined;
    const fPos = focusedKey ? SEAT_LAYOUT.byKey.get(focusedKey) : undefined;
    if (hPos) rows.add(hPos.row);
    if (fPos) rows.add(fPos.row);
    for (const seat of validSeats) if (selectedIds.has(seat.id)) rows.add(seat.row);
    return rows;
  }, [hoveredKey, focusedKey, validSeats, selectedIds]);
  const clearHover = useCallback(() => setHoveredKey(null), []);
  return { highlightedRows, onPointerMove, onBlur, clearHover };
}
