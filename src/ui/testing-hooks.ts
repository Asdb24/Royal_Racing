import { vi } from 'vitest';

const sameDeps = (a?: unknown[], b?: unknown[]) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

/** Runs a component's hooks by hand, so a test can look at its state without a browser. */
export function createHookDriver(moreHooks: Record<string, unknown> = {}) {
  const refs: Array<{ current: unknown }> = [];
  const states: unknown[] = [];
  const effects: Array<{ deps?: unknown[]; fn: () => void | (() => void); cleanup?: () => void }> = [];
  let refIdx = 0;
  let stateIdx = 0;
  let effectIdx = 0;

  vi.doMock('react', () => ({
    ...moreHooks,
    useRef: <T,>(init: T) => {
      const i = refIdx++;
      if (!refs[i]) refs[i] = { current: init };
      return refs[i];
    },
    useState: <T,>(init: T | (() => T)) => {
      const i = stateIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => T)() : init;
      const set = (next: T | ((p: T) => T)) => {
        states[i] = typeof next === 'function' ? (next as (p: T) => T)(states[i] as T) : next;
      };
      return [states[i] as T, set] as const;
    },
    useCallback: <T,>(fn: T) => fn,
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const i = effectIdx++;
      const prev = effects[i];
      if (!prev || !sameDeps(prev.deps, deps)) {
        prev?.cleanup?.();
        effects[i] = { deps, fn };
      }
    },
  }));

  const run = (fn: () => void) => {
    refIdx = 0;
    stateIdx = 0;
    effectIdx = 0;
    fn();
    for (const eff of effects) {
      if (!eff.cleanup) {
        const c = eff.fn();
        eff.cleanup = typeof c === 'function' ? c : () => {};
      }
    }
  };
  const cleanup = () => {
    for (const eff of effects) eff.cleanup?.();
    refs.length = 0;
    states.length = 0;
    effects.length = 0;
  };
  return { states, run, cleanup };
}

/** A `document` and `window` whose tab can be hidden and shown again. */
export function stubWakeGlobals() {
  const docListeners = new Map<string, Set<(ev: Event) => void>>();
  const winListeners = new Map<string, Set<(ev: Event) => void>>();
  const addTo = (map: Map<string, Set<(ev: Event) => void>>, type: string, fn: (ev: Event) => void) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type)!.add(fn);
  };
  const doc = {
    hidden: false,
    addEventListener: (t: string, fn: (ev: Event) => void) => addTo(docListeners, t, fn),
    removeEventListener: (t: string, fn: (ev: Event) => void) => docListeners.get(t)?.delete(fn),
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    addEventListener: (t: string, fn: (ev: Event) => void) => addTo(winListeners, t, fn),
    removeEventListener: (t: string, fn: (ev: Event) => void) => winListeners.get(t)?.delete(fn),
  });
  const setHidden = (hidden: boolean) => {
    doc.hidden = hidden;
    for (const fn of docListeners.get('visibilitychange') ?? []) fn(new Event('visibilitychange'));
  };
  return { winListeners, setHidden };
}
