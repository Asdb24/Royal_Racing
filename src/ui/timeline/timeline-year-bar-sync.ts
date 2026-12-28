export interface YearBarCache {
  el: HTMLElement;
  readout: HTMLElement | null;
  list: HTMLElement | null;
  pills: HTMLAnchorElement[];
  pillCenters: number[];
  listWidth: number;
  maxScroll: number;
  top: number;
  stuck: boolean | null;
  headerShown: boolean | null;
  shift: number;
  activeIdx: number;
}

export function measureYearBar(yearBar: HTMLElement | null, root: HTMLElement): YearBarCache | null {
  if (!yearBar) return null;
  const list = yearBar.querySelector<HTMLElement>('.rr-timeline-yearbar-list');
  const pills = Array.from(yearBar.querySelectorAll<HTMLAnchorElement>('a[data-year]'));
  const listWidth = list?.clientWidth ?? 0;
  const maxScroll = list ? Math.max(0, list.scrollWidth - listWidth) : 0;
  const activeIdx = pills.findIndex((pill) => pill.dataset.active === 'true');
  return {
    el: yearBar,
    readout: yearBar.querySelector<HTMLElement>('[data-year-readout="1"]'),
    list,
    pills,
    pillCenters: pills.map((pill) => pill.offsetLeft + pill.offsetWidth / 2),
    listWidth,
    maxScroll,
    top: root.getBoundingClientRect().top + window.scrollY,
    stuck: null,
    headerShown: null,
    shift: -1,
    activeIdx: activeIdx >= 0 ? activeIdx : 0,
  };
}

export function scrollPillIntoBarView(bar: YearBarCache, index: number): void {
  if (!bar.list || bar.maxScroll <= 4 || index < 0 || index >= bar.pillCenters.length) return;
  const target = bar.pillCenters[index]! - bar.listWidth / 2;
  const next = Math.max(0, Math.min(bar.maxScroll, Math.round(target)));
  if (Math.abs(bar.list.scrollLeft - next) > 2) {
    bar.list.scrollLeft = next;
  }
}

export function syncYearBarActive(bar: YearBarCache | null, activeYear: string | null): void {
  if (!bar || !activeYear) return;
  if (bar.readout && bar.readout.textContent !== activeYear) {
    bar.readout.textContent = activeYear;
  }
  const nextIdx = bar.pills.findIndex((pill) => pill.dataset.year === activeYear);
  if (nextIdx < 0) return;

  if (bar.activeIdx !== nextIdx) {
    const prev = bar.pills[bar.activeIdx];
    if (prev) {
      prev.dataset.active = 'false';
      prev.removeAttribute('aria-current');
    }
    const next = bar.pills[nextIdx]!;
    next.dataset.active = 'true';
    next.setAttribute('aria-current', 'location');
    bar.activeIdx = nextIdx;
  }
  scrollPillIntoBarView(bar, nextIdx);
}

export function syncYearBarChrome(
  bar: YearBarCache | null,
  siteHeader: HTMLElement | null,
  headerHeight: number,
  scrollY: number,
): void {
  if (!bar) return;
  const headerVisible = siteHeader ? siteHeader.dataset.hidden !== 'true' : false;
  const rawShift = headerVisible
    ? Math.max(0, Math.min(headerHeight, Math.round(scrollY + headerHeight - bar.top)))
    : 0;
  const isStuck = scrollY >= bar.top;
  const showOffset = rawShift > 0;

  if (bar.stuck !== isStuck) {
    bar.stuck = isStuck;
    bar.el.dataset.stuck = isStuck ? 'true' : 'false';
  }
  if (bar.headerShown !== showOffset) {
    bar.headerShown = showOffset;
    bar.el.dataset.headerVisible = showOffset ? 'true' : 'false';
  }
  if (bar.shift !== rawShift) {
    bar.shift = rawShift;
    bar.el.style.setProperty('--rr-yearbar-shift', `${rawShift}px`);
  }
}

export function attachYearBarKeyboard(getBar: () => YearBarCache | null): () => void {
  const bar = getBar();
  const list = bar?.list;
  if (!bar || !list) return () => {};

  const onKeyDown = (event: KeyboardEvent) => {
    const currentBar = getBar();
    if (!currentBar || currentBar.pills.length === 0) return;
    const focused = document.activeElement as HTMLAnchorElement | null;
    const idx = focused ? currentBar.pills.indexOf(focused) : -1;
    if (idx < 0) return;

    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = Math.min(currentBar.pills.length - 1, idx + 1);
    else if (event.key === 'ArrowLeft') nextIdx = Math.max(0, idx - 1);
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = currentBar.pills.length - 1;
    else return;

    event.preventDefault();
    const target = currentBar.pills[nextIdx];
    if (!target) return;
    target.focus({ preventScroll: true });
    scrollPillIntoBarView(currentBar, nextIdx);
  };

  const onFocusIn = (event: FocusEvent) => {
    const currentBar = getBar();
    if (!currentBar) return;
    const idx = currentBar.pills.indexOf(event.target as HTMLAnchorElement);
    if (idx >= 0) scrollPillIntoBarView(currentBar, idx);
  };

  list.addEventListener('keydown', onKeyDown);
  list.addEventListener('focusin', onFocusIn);
  return () => {
    list.removeEventListener('keydown', onKeyDown);
    list.removeEventListener('focusin', onFocusIn);
  };
}
