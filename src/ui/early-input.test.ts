import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeEvent {
  type: string;
  bubbles: boolean;
  constructor(type: string, init?: { bubbles?: boolean }) {
    this.type = type;
    this.bubbles = Boolean(init?.bubbles);
  }
}

class FakeElement {
  isConnected = true;
  disabled = false;
  protected disabledBySelector = false;
  listeners = new Map<string, Array<(ev: unknown) => void>>();

  setDisabledByFieldset(flag: boolean): void {
    this.disabledBySelector = flag;
  }

  matches(selector: string): boolean {
    if (selector === ':disabled') return this.disabled || this.disabledBySelector;
    return false;
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(type, list.filter((item) => item !== fn));
  }

  dispatchEvent(ev: FakeEvent): boolean {
    for (const fn of this.listeners.get(ev.type) ?? []) fn(ev);
    return true;
  }
}

class FakeOption {
  selected: boolean;
  defaultSelected: boolean;
  constructor(selected: boolean, defaultSelected: boolean) {
    this.selected = selected;
    this.defaultSelected = defaultSelected;
  }
}

class FakeSelect extends FakeElement {
  multiple = false;
  options: FakeOption[];
  value: string;
  get selectedIndex(): number {
    return this.options.findIndex((o) => o.selected);
  }
  constructor(value: string, options: FakeOption[]) {
    super();
    this.value = value;
    this.options = options;
  }
}

class FakeInput extends FakeElement {
  type: string;
  value: string;
  defaultValue: string;
  checked: boolean;
  defaultChecked: boolean;
  selectionStart: number | null = null;
  selectionEnd: number | null = null;
  clicks = 0;

  constructor(opts: {
    type?: string;
    value?: string;
    defaultValue?: string;
    checked?: boolean;
    defaultChecked?: boolean;
  }) {
    super();
    this.type = opts.type ?? 'text';
    this.value = opts.value ?? '';
    this.defaultValue = opts.defaultValue ?? '';
    this.checked = opts.checked ?? false;
    this.defaultChecked = opts.defaultChecked ?? false;
  }

  setSelectionRange(start: number | null, end: number | null): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  click(): void {
    this.clicks += 1;
    this.checked = !this.checked;
  }
}

class FakeTextArea extends FakeElement {
  value = '';
  defaultValue = '';
  selectionStart: number | null = null;
  selectionEnd: number | null = null;
  setSelectionRange(start: number | null, end: number | null): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

function setupGlobals(controls: FakeElement[]) {
  const form = new FakeElement();
  Object.defineProperty(form, 'elements', { value: controls });
  const scope = {
    querySelectorAll: () => controls,
    closest: (selector: string) => (selector === 'form' ? form : null),
  };

  vi.stubGlobal('Event', FakeEvent);
  vi.stubGlobal('HTMLSelectElement', FakeSelect);
  vi.stubGlobal('HTMLInputElement', FakeInput);
  vi.stubGlobal('HTMLTextAreaElement', FakeTextArea);
  vi.stubGlobal('document', { activeElement: null });
  return { form, scope };
}

describe('early-input hydration window & disabled hardening (Item 5)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('react');
    vi.unstubAllGlobals();
  });

  it('replays early input during initial hydration and skips disabled / fieldset-disabled controls', async () => {
    const activeSelect = new FakeSelect('b', [new FakeOption(false, true), new FakeOption(true, false)]);
    const disabledInput = new FakeInput({ type: 'checkbox', checked: true, defaultChecked: false });
    disabledInput.disabled = true;
    const fieldsetSelect = new FakeSelect('b', [new FakeOption(false, true), new FakeOption(true, false)]);
    fieldsetSelect.setDisabledByFieldset(true);
    const becomesDisabled = new FakeInput({ type: 'checkbox', checked: true, defaultChecked: false });

    const { scope } = setupGlobals([activeSelect, disabledInput, fieldsetSelect, becomesDisabled]);
    const activeChanges = vi.fn();
    const fieldsetChanges = vi.fn();
    activeSelect.addEventListener('change', activeChanges);
    fieldsetSelect.addEventListener('change', fieldsetChanges);

    const { captureEarlyInput } = await import('./early-input');
    const replay = captureEarlyInput(scope as unknown as ParentNode);

    becomesDisabled.setDisabledByFieldset(true);
    replay();

    expect(activeChanges).toHaveBeenCalledTimes(1);
    expect(disabledInput.clicks).toBe(0);
    expect(fieldsetChanges).toHaveBeenCalledTimes(0);
    expect(becomesDisabled.clicks).toBe(0);
  });
});

describe('KeepEarlyInput StrictMode and soft navigation (Item 5)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('react');
    vi.unstubAllGlobals();
  });

  it('StrictMode double-mount replays only once, and soft navigation skips captureEarlyInput while keeping keepChosenOptions', async () => {
    const select = new FakeSelect('b', [new FakeOption(false, true), new FakeOption(true, false)]);
    const { form, scope } = setupGlobals([select]);
    const changes = vi.fn();
    select.addEventListener('change', changes);

    let hydrating = true;
    const layoutCleanups: Array<() => void> = [];
    const layoutEffects: Array<() => void | (() => void)> = [];
    vi.doMock('react', () => ({
      useRef: () => ({ current: { parentElement: scope } }),
      useLayoutEffect: (fn: () => void | (() => void)) => {
        layoutEffects.push(fn);
      },
      useState: (initial: unknown) => [initial],
      useSyncExternalStore: (_subscribe: unknown, client: () => boolean, server: () => boolean) =>
        hydrating ? server() : client(),
    }));

    const { KeepEarlyInput } = await import('./keep-early-input');

    // Mount 1 (StrictMode)
    KeepEarlyInput();
    const cleanup1 = layoutEffects.pop()!();
    if (cleanup1) layoutCleanups.push(cleanup1);
    // StrictMode unmount 1 before microtask runs
    for (const c of layoutCleanups.splice(0)) c();

    // Mount 2 (StrictMode)
    KeepEarlyInput();
    const cleanup2 = layoutEffects.pop()!();
    if (cleanup2) layoutCleanups.push(cleanup2);

    await Promise.resolve();
    expect(changes).toHaveBeenCalledTimes(1);

    hydrating = false;
    // Soft navigation mounts a new KeepEarlyInput
    changes.mockClear();
    KeepEarlyInput();
    const cleanup3 = layoutEffects.pop()!();
    await Promise.resolve();
    expect(changes).toHaveBeenCalledTimes(0);

    // keepChosenOptions still updates defaultSelected on form reset during soft nav
    form.dispatchEvent(new FakeEvent('reset'));
    expect(select.options[0]?.defaultSelected).toBe(false);
    expect(select.options[1]?.defaultSelected).toBe(true);

    cleanup3?.();
    for (const c of layoutCleanups.splice(0)) c();
  });
});
