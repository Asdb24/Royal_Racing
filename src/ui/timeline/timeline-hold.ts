const MANUAL_HOLD_MS = 900;
const SCROLL_KEYS = new Set(['End', 'Home', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', ' ']);

export interface ManualYearHold {
  start: () => void;
  clear: () => void;
  isActive: () => boolean;
  attach: () => () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function createManualYearHold(onExpire: () => void): ManualYearHold {
  let holdUntil = 0;
  let timer = 0;

  const clearTimer = () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
  };

  const clear = () => {
    clearTimer();
    holdUntil = 0;
  };

  const start = () => {
    clearTimer();
    holdUntil = Date.now() + MANUAL_HOLD_MS;
    timer = window.setTimeout(() => {
      timer = 0;
      holdUntil = 0;
      onExpire();
    }, MANUAL_HOLD_MS + 10);
  };

  const isActive = () => holdUntil > 0 && Date.now() < holdUntil;

  const clearIfHeld = () => {
    if (holdUntil > 0) {
      clear();
      onExpire();
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || !SCROLL_KEYS.has(event.key) || isEditableTarget(event.target)) {
      return;
    }
    clearIfHeld();
  };

  const attach = () => {
    window.addEventListener('wheel', clearIfHeld, { passive: true });
    window.addEventListener('touchmove', clearIfHeld, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    window.addEventListener('pointerdown', clearIfHeld, { passive: true });
    return () => {
      clear();
      window.removeEventListener('wheel', clearIfHeld);
      window.removeEventListener('touchmove', clearIfHeld);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', clearIfHeld);
    };
  };

  return { start, clear, isActive, attach };
}
