import type { RaceCountry, RaceSurface } from '@/race-sim';
import { drawFrame, type DrawRunnerVisual, type DrawWorkspace } from '@/race-sim/draw';
import {
  buildSnapshot,
  createInitialRaceState,
  prefersReducedNow,
  readSeedOverride,
  syncCanvasDimensions,
  updateMobileCamera,
  type CanvasDims,
  type RaceHudSnapshot,
} from './race-camera';
import { createFinishTimers, stepRaceWithFinish, type FinishTimers } from './race-finish';

export type { RaceHudSnapshot };

export interface RaceLoopConfig {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  workspace: DrawWorkspace;
  stageEl: HTMLElement | null;
  lensEl: HTMLDivElement | null;
  camEl: HTMLDivElement | null;
  baseSeed: number;
  runnerCount: number;
  playIntro: boolean;
  isPlaying: () => boolean;
  isRestartHeld: () => boolean;
  getDrawProps: () => {
    surface: RaceSurface;
    country: RaceCountry;
    mirrored: boolean;
    runners: readonly DrawRunnerVisual[];
  };
  onReducedPause: () => void;
  onHudUpdate: (snapshot: RaceHudSnapshot) => void;
  onIntroConsumed: () => void;
}

export interface RaceLoopHandle {
  wake: () => void;
  dispose: () => void;
}

interface LoopRuntime {
  inView: boolean;
  tabVisible: boolean;
  highContrast: boolean;
  lastTs: number;
  lastHudTs: number;
  introElapsed: number;
  rafId: number;
  disposed: boolean;
}

const HUD_INTERVAL_MS = 200;
const MAX_FRAME_ELAPSED_S = 0.1;

function attachLoopObservers(
  config: RaceLoopConfig,
  rt: LoopRuntime,
  syncSizes: () => void,
  renderOnce: () => void,
  wake: () => void,
): () => void {
  const ro = new ResizeObserver(syncSizes);
  ro.observe(config.canvas);
  if (config.lensEl) ro.observe(config.lensEl);

  const io = new IntersectionObserver(
    (entries) => {
      const next = entries[0]?.isIntersecting ?? true;
      const becameVisible = next && !rt.inView;
      rt.inView = next;
      if (becameVisible) { rt.lastTs = 0; wake(); }
    },
    { threshold: 0.05 },
  );
  if (config.stageEl) io.observe(config.stageEl);

  const onVis = () => {
    rt.tabVisible = !document.hidden;
    rt.lastTs = 0;
    if (rt.tabVisible) wake();
  };
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onMotion = () => { if (prefersReducedNow()) { config.onReducedPause(); renderOnce(); } };
  const mo = new MutationObserver(() => {
    rt.highContrast = document.documentElement.dataset.contrast === 'high';
    if (document.documentElement.dataset.motion === 'off') config.onReducedPause();
    renderOnce();
    if (config.isPlaying()) wake();
  });
  let dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  const onDprChange = () => {
    dprMq.removeEventListener('change', onDprChange);
    dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dprMq.addEventListener('change', onDprChange);
    syncSizes();
  };

  document.addEventListener('visibilitychange', onVis);
  mq.addEventListener('change', onMotion);
  dprMq.addEventListener('change', onDprChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-contrast', 'data-motion'] });

  return () => {
    ro.disconnect();
    io.disconnect();
    mo.disconnect();
    mq.removeEventListener('change', onMotion);
    dprMq.removeEventListener('change', onDprChange);
    document.removeEventListener('visibilitychange', onVis);
  };
}

function renderState(
  config: RaceLoopConfig,
  state: ReturnType<typeof createInitialRaceState>,
  rt: LoopRuntime,
  dims: CanvasDims,
  timers: FinishTimers,
): void {
  if (config.canvas.width <= 0 || config.canvas.height <= 0) return;
  const p = config.getDrawProps();
  const introGateLoad =
    config.isPlaying() && rt.introElapsed < 1.35
      ? Math.max(0, Math.min(1, (rt.introElapsed - 0.15) / 1.15))
      : 1;
  drawFrame(
    config.ctx,
    state,
    {
      surface: p.surface,
      country: p.country,
      mirrored: p.mirrored,
      runners: p.runners,
      highContrast: rt.highContrast,
      introGateLoad,
      compactBadges: dims.viewW >= 900,
      motionScale: timers.motionScale,
    },
    config.workspace,
  );
  updateMobileCamera(config.camEl, state, p.mirrored, dims);
}

function ordersEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function createLoopRuntime(useIntro: boolean): LoopRuntime {
  return {
    inView: true,
    tabVisible: !document.hidden,
    highContrast: document.documentElement.dataset.contrast === 'high',
    lastTs: 0,
    lastHudTs: 0,
    introElapsed: useIntro ? 0 : 2,
    rafId: 0,
    disposed: false,
  };
}

function syncStageAttrs(stageEl: HTMLElement | null, snap: RaceHudSnapshot): void {
  if (!stageEl) return;
  const lead = String(snap.leadDistance);
  if (stageEl.dataset.leadDistance !== lead) stageEl.dataset.leadDistance = lead;
  const photo = String(snap.isPhotoFinish);
  if (stageEl.dataset.photoFinish !== photo) stageEl.dataset.photoFinish = photo;
  const freezing = String(snap.photoFreezing);
  if (stageEl.dataset.photoFreezing !== freezing) stageEl.dataset.photoFreezing = freezing;
  const margin = snap.finishMargin !== null ? snap.finishMargin.toFixed(1) : '';
  if (stageEl.dataset.finishMargin !== margin) stageEl.dataset.finishMargin = margin;
}

function createHudPusher(
  config: RaceLoopConfig,
  timers: FinishTimers,
) {
  let lastOrder: number[] = [];
  let lastPhoto = false;
  let lastFreezing = false;

  const isUrgent = (state: ReturnType<typeof createInitialRaceState>): boolean => {
    const winner = state.order[0] ?? null;
    const freezing = timers.photoFreezeLeft > 0;
    return (
      state.phase !== timers.phase ||
      winner !== timers.winner ||
      timers.isPhotoFinish !== lastPhoto ||
      freezing !== lastFreezing
    );
  };

  const push = (snap: RaceHudSnapshot, force: boolean) => {
    syncStageAttrs(config.stageEl, snap);
    const changed =
      force ||
      snap.phase !== timers.phase ||
      snap.winnerIndex !== timers.winner ||
      snap.isPhotoFinish !== lastPhoto ||
      snap.photoFreezing !== lastFreezing ||
      !ordersEqual(snap.order, lastOrder);
    if (!changed) return;
    timers.phase = snap.phase;
    timers.winner = snap.winnerIndex;
    lastPhoto = snap.isPhotoFinish;
    lastFreezing = snap.photoFreezing;
    lastOrder = snap.order;
    config.onHudUpdate(snap);
  };

  return { isUrgent, push };
}

export function startRaceLoop(config: RaceLoopConfig): RaceLoopHandle {
  const count = Math.min(8, Math.max(2, config.runnerCount));
  const initialReduced = prefersReducedNow();
  const useIntro = config.playIntro && !initialReduced;
  if (useIntro) config.onIntroConsumed();

  const timers = createFinishTimers(readSeedOverride(config.baseSeed));
  let state = createInitialRaceState(timers.seed, count, initialReduced);
  timers.phase = state.phase;
  timers.winner = state.order[0] ?? null;
  if (initialReduced) config.onReducedPause();

  const dims: CanvasDims = { lensW: 0, lensH: 0, camW: 0, camH: 0, viewW: window.innerWidth };
  const rt = createLoopRuntime(useIntro);
  const hud = createHudPusher(config, timers);
  const renderOnce = () => renderState(config, state, rt, dims, timers);
  const shouldRun = () => !rt.disposed && config.isPlaying() && rt.inView && rt.tabVisible;

  const tick = (now: number) => {
    rt.rafId = 0;
    if (!shouldRun()) return;
    const elapsed = rt.lastTs > 0 ? Math.min(MAX_FRAME_ELAPSED_S, (now - rt.lastTs) / 1000) : 0;
    rt.lastTs = now;
    if (dims.camW > 0) {
      if (rt.introElapsed < 1.6) rt.introElapsed += elapsed;
      state = stepRaceWithFinish(state, elapsed, count, timers, prefersReducedNow(), config.isRestartHeld());
      renderOnce();
      if (now - rt.lastHudTs >= HUD_INTERVAL_MS || hud.isUrgent(state)) {
        rt.lastHudTs = now;
        hud.push(buildSnapshot(state, timers), false);
      }
    }
    if (shouldRun()) rt.rafId = window.requestAnimationFrame(tick);
  };

  const wake = () => {
    if (rt.rafId === 0 && shouldRun()) { rt.lastTs = 0; rt.rafId = window.requestAnimationFrame(tick); }
  };
  const syncSizes = () => { syncCanvasDimensions(config.canvas, config.lensEl, config.camEl, dims); renderOnce(); };

  syncSizes();
  hud.push(buildSnapshot(state, timers), true);
  const detachObservers = attachLoopObservers(config, rt, syncSizes, renderOnce, wake);
  wake();

  return {
    wake,
    dispose: () => {
      rt.disposed = true;
      if (rt.rafId !== 0) window.cancelAnimationFrame(rt.rafId);
      rt.rafId = 0;
      detachObservers();
    },
  };
}
