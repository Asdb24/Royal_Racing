import {
  createSeasonScrollRevealController,
  MAX_ROW_SLOTS,
  type SeasonScrollRevealController,
} from './season-scroll-reveal';

export function clearMonthState(root: HTMLElement): void {
  delete root.dataset.activeMonth;
  root.querySelectorAll<HTMLElement>('.rr-season-month-heading').forEach((h) => {
    delete h.dataset.monthActive;
  });
  root.querySelectorAll<SVGElement>('[data-map-venue]').forEach((n) => {
    delete n.dataset.monthHit;
  });
  const caption = root.querySelector<HTMLElement>('[data-map-month-label]');
  if (caption) caption.hidden = true;
}

interface MonthDomCache {
  root: HTMLElement;
  headings: HTMLElement[];
  mapNodes: SVGElement[];
  caption: HTMLElement | null;
  venueSetsByMonth: Record<string, ReadonlySet<string>>;
  monthLabels: Record<string, string>;
}

function applyCachedMonth(cache: MonthDomCache, yearMonth: string, force = false): void {
  if (!force && cache.root.dataset.activeMonth === yearMonth) return;
  cache.root.dataset.activeMonth = yearMonth;
  for (const heading of cache.headings) {
    const next = heading.dataset.monthHeading === yearMonth ? 'true' : 'false';
    if (heading.dataset.monthActive !== next) heading.dataset.monthActive = next;
  }
  const activeSet = cache.venueSetsByMonth[yearMonth];
  for (const node of cache.mapNodes) {
    const next = activeSet?.has(node.dataset.mapVenue ?? '') ? 'true' : 'false';
    if (node.dataset.monthHit !== next) node.dataset.monthHit = next;
  }
  if (cache.caption) {
    const text = cache.monthLabels[yearMonth] ?? '';
    if (cache.caption.textContent !== text) cache.caption.textContent = text;
    cache.caption.hidden = text.length === 0;
  }
}

export function watchHeaderHidden(root: HTMLElement): () => void {
  const header = document.querySelector<HTMLElement>('.rr-site-header');
  if (!header) return () => {};
  const sync = () => {
    if (header.dataset.hidden === 'true') root.dataset.headerHidden = 'true';
    else delete root.dataset.headerHidden;
  };
  sync();
  const mo = new MutationObserver(sync);
  mo.observe(header, { attributes: true, attributeFilter: ['data-hidden'] });
  return () => {
    mo.disconnect();
    delete root.dataset.headerHidden;
  };
}

export function watchMonthHeadings(
  root: HTMLElement,
  venueSlugsByMonth: Record<string, string[]>,
  monthLabels: Record<string, string>,
): () => void {
  const sections = [...root.querySelectorAll<HTMLElement>('.rr-season-month[data-month]')];
  if (sections.length === 0) return () => {};

  const venueSetsByMonth: Record<string, ReadonlySet<string>> = {};
  for (const [ym, slugs] of Object.entries(venueSlugsByMonth)) {
    venueSetsByMonth[ym] = new Set(slugs);
  }
  const cache: MonthDomCache = {
    root,
    headings: [...root.querySelectorAll<HTMLElement>('.rr-season-month-heading')],
    mapNodes: [...root.querySelectorAll<SVGElement>('[data-map-venue]')],
    caption: root.querySelector<HTMLElement>('[data-map-month-label]'),
    venueSetsByMonth,
    monthLabels,
  };

  const firstMonth = sections[0]?.dataset.month;
  if (firstMonth) applyCachedMonth(cache, firstMonth, true);

  const visible = new Set<string>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const ym = (entry.target as HTMLElement).dataset.month;
        if (!ym) continue;
        if (entry.isIntersecting) visible.add(ym);
        else visible.delete(ym);
      }
      const chosen = [...visible].sort()[0];
      if (chosen) applyCachedMonth(cache, chosen);
    },
    { rootMargin: '-18% 0px -55% 0px', threshold: 0 },
  );
  for (const sec of sections) io.observe(sec);
  return () => io.disconnect();
}

function markRowsRevealed(rows: readonly HTMLElement[], skip: boolean): void {
  let slot = skip ? MAX_ROW_SLOTS : 0;
  for (const row of rows) {
    if (slot < MAX_ROW_SLOTS) {
      row.style.setProperty('--rr-row-slot', String(slot));
      row.dataset.seasonVisible = '1';
    } else {
      row.dataset.seasonVisible = 'skip';
    }
    slot += 1;
  }
}

function freezeAnimatedRows(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('.rr-season-row[data-season-visible="1"]').forEach((row) => {
    row.style.removeProperty('--rr-row-slot');
    row.dataset.seasonVisible = 'skip';
  });
}

function createRevealBatcher(controller: SeasonScrollRevealController) {
  let revealRafId = 0;
  let queuedAt = 0;
  let pendingReveal: HTMLElement[] = [];

  const flushReveal = () => {
    revealRafId = 0;
    if (pendingReveal.length === 0) return;
    const batch = pendingReveal;
    pendingReveal = [];
    markRowsRevealed(batch, controller.shouldSkipOnDeferredReveal(queuedAt, performance.now()));
  };

  const cancel = () => {
    if (revealRafId) {
      window.cancelAnimationFrame(revealRafId);
      revealRafId = 0;
    }
  };

  return {
    skipNow(entering: readonly HTMLElement[]) {
      cancel();
      if (pendingReveal.length > 0) {
        markRowsRevealed(pendingReveal, true);
        pendingReveal = [];
      }
      markRowsRevealed(entering, true);
    },
    enqueue(entering: readonly HTMLElement[], now: number) {
      if (pendingReveal.length === 0) queuedAt = now;
      pendingReveal.push(...entering);
      if (!revealRafId) revealRafId = window.requestAnimationFrame(flushReveal);
    },
    dispose() {
      cancel();
      pendingReveal = [];
    },
  };
}

export function watchSeasonRows(root: HTMLElement): () => void {
  const rows = [...root.querySelectorAll<HTMLElement>('.rr-season-row[data-season-reveal="rise"]')];
  if (rows.length === 0) return () => {};
  root.dataset.seasonMotion = '1';

  const thresholdY = window.innerHeight * 0.96;
  const pending = rows.filter(
    (row) =>
      row.dataset.seasonVisible !== '1' &&
      row.dataset.seasonVisible !== 'skip' &&
      row.getBoundingClientRect().top >= thresholdY,
  );
  if (pending.length === 0) return () => {};

  const controller = createSeasonScrollRevealController({
    initialY: window.scrollY,
    initialNow: performance.now(),
    getViewportHeight: () => window.innerHeight,
  });
  const batcher = createRevealBatcher(controller);
  let frameRafId = 0;

  const onFrame = () => {
    frameRafId = 0;
    if (controller.onFrame(performance.now())) frameRafId = window.requestAnimationFrame(onFrame);
  };
  const onScroll = () => {
    controller.onScroll(window.scrollY, performance.now());
    if (!frameRafId) frameRafId = window.requestAnimationFrame(onFrame);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  const io = new IntersectionObserver(
    (entries) => {
      const entering = entries
        .filter((entry) => entry.isIntersecting)
        .map((entry) => entry.target as HTMLElement);
      if (entering.length === 0) return;
      for (const row of entering) io.unobserve(row);
      const now = performance.now();
      controller.onScroll(window.scrollY, now);
      if (!frameRafId) frameRafId = window.requestAnimationFrame(onFrame);
      if (controller.shouldSkipImmediately(now)) batcher.skipNow(entering);
      else batcher.enqueue(entering, now);
    },
    { rootMargin: '0px 0px -4% 0px', threshold: 0.01 },
  );
  for (const row of pending) io.observe(row);
  return () => {
    window.removeEventListener('scroll', onScroll);
    if (frameRafId) window.cancelAnimationFrame(frameRafId);
    batcher.dispose();
    io.disconnect();
    freezeAnimatedRows(root);
  };
}
