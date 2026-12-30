import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = () => void;

/** `slept` moves only the wall clock, as a browser that stops `performance.now()` during sleep does. */
function stubPage() {
  const heard = new Map<string, Listener[]>();
  const add = (type: string, fn: Listener) => heard.set(type, [...(heard.get(type) ?? []), fn]);
  const doc = { hidden: false, addEventListener: add };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { addEventListener: add });
  const fire = (type: string) => (heard.get(type) ?? []).forEach((fn) => fn());
  return {
    doc,
    fire,
    setHidden: (hidden: boolean) => {
      doc.hidden = hidden;
      fire('visibilitychange');
    },
    slept: (ms: number) => vi.setSystemTime(Date.now() + ms),
  };
}

describe('pageTimeMs', () => {
  let page: ReturnType<typeof stubPage>;
  let pageTimeMs: () => number;

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    page = stubPage();
    ({ pageTimeMs } = await import('./page-time'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('counts sleep while the page was hidden, once', () => {
    const start = pageTimeMs();
    page.setHidden(true);
    vi.advanceTimersByTime(2_000);
    page.slept(60_000);
    page.setHidden(false);
    expect(pageTimeMs() - start).toBe(62_000);
    page.setHidden(true);
    page.setHidden(false);
    expect(pageTimeMs() - start).toBe(62_000);
  });

  it('counts sleep even when it is read before the page hears that it is seen again', () => {
    const start = pageTimeMs();
    page.setHidden(true);
    page.slept(60_000);
    page.doc.hidden = false;
    expect(pageTimeMs() - start).toBe(60_000);
    page.fire('visibilitychange');
    expect(pageTimeMs() - start).toBe(60_000);
  });

  it('ignores a visitor clock corrected in either direction', () => {
    const start = pageTimeMs();
    page.slept(900_000);
    vi.advanceTimersByTime(1_000);
    expect(pageTimeMs() - start).toBe(1_000);
    page.setHidden(true);
    page.slept(-3_600_000);
    page.setHidden(false);
    expect(pageTimeMs() - start).toBe(1_000);
  });

  it('counts the time a page waited in the Back cache', () => {
    const start = pageTimeMs();
    page.fire('pagehide');
    page.setHidden(true);
    page.slept(30_000);
    page.doc.hidden = false;
    page.fire('pageshow');
    expect(pageTimeMs() - start).toBe(30_000);
  });
});
