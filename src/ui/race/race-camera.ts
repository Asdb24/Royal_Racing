import {
  advanceRace,
  createRace,
  interpolatedRunner,
  slowMotion,
  standings,
  type RacePhase,
  type RaceState,
} from '@/race-sim';
import {
  VIEWBOX_HEIGHT,
  VIEWBOX_WIDTH,
  VIEWBOX_X,
  VIEWBOX_Y,
  projectTrackPoint,
  resolveCanvasSize,
} from '@/race-sim/draw';

export interface RaceHudSnapshot {
  leadDistance: number;
  order: number[];
  gates: number[];
  phase: RacePhase;
  winnerIndex: number | null;
}

export interface CanvasDims {
  lensW: number;
  lensH: number;
  camW: number;
  camH: number;
  viewW: number;
}

export interface LoopTimers {
  postFinish: number;
  seed: number;
  phase: RacePhase;
  winner: number | null;
}

const POST_FINISH_DELAY_S = 4;
const REDUCED_PREVIEW_S = 14;
const MOBILE_CAM_BREAKPOINT = 900;
const MAX_UINT32 = 0xffffffff;

export function prefersReducedNow(): boolean {
  return (
    document.documentElement.dataset.motion === 'off' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function readSeedOverride(fallback: number): number {
  const raw = new URLSearchParams(window.location.search).get('seed');
  if (!raw || !/^\d+$/.test(raw)) return fallback >>> 0;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_UINT32) {
    return fallback >>> 0;
  }
  return parsed >>> 0;
}

export function buildSnapshot(state: RaceState): RaceHudSnapshot {
  let lead = 0;
  for (let i = 0; i < state.runners.length; i += 1) {
    const d = interpolatedRunner(state, i).distance;
    if (d > lead) lead = d;
  }
  return {
    leadDistance: Math.round(lead),
    order: standings(state),
    gates: state.runners.map((r) => r.gate),
    phase: state.phase,
    winnerIndex: state.order[0] ?? null,
  };
}

export function createInitialRaceState(seed: number, count: number, reduced: boolean): RaceState {
  const state = createRace(seed, count);
  if (reduced) {
    for (let elapsed = 0; elapsed < REDUCED_PREVIEW_S; elapsed += 0.05) {
      advanceRace(state, 0.05);
    }
  }
  return state;
}

export function updateMobileCamera(
  camEl: HTMLDivElement | null,
  state: RaceState,
  mirrored: boolean,
  dims: CanvasDims,
): void {
  if (!camEl) return;
  if (dims.viewW >= MOBILE_CAM_BREAKPOINT || dims.camW <= 0 || dims.lensW <= 0) {
    if (camEl.style.transform !== '') camEl.style.transform = '';
    return;
  }
  const n = state.runners.length || 1;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i += 1) {
    const q = interpolatedRunner(state, i);
    const p = projectTrackPoint(q.distance, q.offset, mirrored);
    sumX += p.x;
    sumY += p.y;
  }
  const tx = Math.min(0, Math.max(dims.lensW - dims.camW, dims.lensW / 2 - (sumX / n - VIEWBOX_X) * (dims.camW / VIEWBOX_WIDTH)));
  const ty = Math.min(0, Math.max(dims.lensH - dims.camH, dims.lensH / 2 - (sumY / n - VIEWBOX_Y) * (dims.camH / VIEWBOX_HEIGHT)));
  camEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
}

export function syncCanvasDimensions(
  canvas: HTMLCanvasElement,
  lensEl: HTMLDivElement | null,
  camEl: HTMLDivElement | null,
  dims: CanvasDims,
): void {
  dims.viewW = window.innerWidth;
  if (lensEl) { dims.lensW = lensEl.clientWidth; dims.lensH = lensEl.clientHeight; }
  if (camEl) { dims.camW = camEl.clientWidth; dims.camH = camEl.clientHeight; }
  const next = resolveCanvasSize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
  if (canvas.width !== next.width || canvas.height !== next.height) {
    canvas.width = next.width;
    canvas.height = next.height;
  }
}

export function stepAndMaybeRestart(
  state: RaceState,
  elapsed: number,
  count: number,
  timers: LoopTimers,
): RaceState {
  advanceRace(state, elapsed * slowMotion(state));
  if (state.phase !== 'finished') return state;
  timers.postFinish += elapsed;
  if (timers.postFinish < POST_FINISH_DELAY_S) return state;
  timers.seed = (timers.seed + 1) >>> 0;
  timers.postFinish = 0;
  timers.phase = 'gate';
  timers.winner = null;
  return createRace(timers.seed, count);
}
