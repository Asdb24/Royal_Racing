export interface CountdownHost {
  isHidden: () => boolean;
  setInterval: (cb: () => void, ms: number) => number;
  clearInterval: (id: number) => void;
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  onVisibilityChange: (cb: () => void) => () => void;
  onFocus: (cb: () => void) => () => void;
  onPageShow: (cb: () => void) => () => void;
}

/** Ticks once a second while the page is seen, stops at zero, and catches up when the visitor comes back. */
export function startCountdownTicker(
  readSeconds: () => number,
  onTick: (secs: number) => void,
  host: CountdownHost,
): () => void {
  let intervalId: number | null = null;
  let stopped = false;

  const stopInterval = () => {
    if (intervalId !== null) {
      host.clearInterval(intervalId);
      intervalId = null;
    }
  };

  const runTick = () => {
    if (stopped) return;
    const secs = readSeconds();
    onTick(secs);
    if (secs <= 0) {
      stopInterval();
    }
  };

  const ensureInterval = () => {
    if (stopped || intervalId !== null) return;
    if (readSeconds() <= 0) return;
    intervalId = host.setInterval(() => {
      if (host.isHidden()) return;
      runTick();
    }, 1000);
  };

  const onWake = () => {
    if (host.isHidden()) return;
    runTick();
    ensureInterval();
  };

  const initTimer = host.setTimeout(runTick, 0);
  ensureInterval();
  const offVis = host.onVisibilityChange(onWake);
  const offPageShow = host.onPageShow(onWake);
  const offFocus = host.onFocus(onWake);

  return () => {
    stopped = true;
    host.clearTimeout(initTimer);
    stopInterval();
    offVis();
    offPageShow();
    offFocus();
  };
}

export function browserCountdownHost(): CountdownHost {
  return {
    isHidden: () => document.hidden,
    setInterval: (cb, ms) => window.setInterval(cb, ms),
    clearInterval: (id) => window.clearInterval(id),
    setTimeout: (cb, ms) => window.setTimeout(cb, ms),
    clearTimeout: (id) => window.clearTimeout(id),
    onVisibilityChange: (cb) => {
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
    onFocus: (cb) => {
      window.addEventListener('focus', cb);
      return () => window.removeEventListener('focus', cb);
    },
    onPageShow: (cb) => {
      window.addEventListener('pageshow', cb);
      return () => window.removeEventListener('pageshow', cb);
    },
  };
}
