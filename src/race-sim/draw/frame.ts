import { interpolatedRunner, type RaceState } from '../race-state';
import { computeBendBank, computeStridePhase, projectTrackPoint } from './gait';
import { drawHoofSpray } from './hoof-spray';
import { drawHorseGlyph } from './horse-glyph';
import { computeBadgeLayout, drawNumberBadges } from './number-badges';
import { drawStartingGate } from './starting-gate';
import {
  VIEWBOX_HEIGHT,
  VIEWBOX_WIDTH,
  VIEWBOX_X,
  VIEWBOX_Y,
  type DrawFrameOptions,
  type DrawWorkspace,
} from './types';

const GATE_FADE_END_TIME = 0.8;

function populateWorkspace(
  state: RaceState,
  options: DrawFrameOptions,
  ws: DrawWorkspace,
): number {
  const count = Math.min(state.runners.length, ws.capacity);
  const gateLoad = options.introGateLoad ?? 1;
  const loadPullBack = state.phase === 'gate' && gateLoad < 1 ? (1 - gateLoad) * 28 : 0;

  for (let i = 0; i < count; i += 1) {
    const runner = state.runners[i];
    if (!runner) continue;
    const interp = interpolatedRunner(state, i);
    const drawDist = interp.distance - loadPullBack;
    const pt = projectTrackPoint(drawDist, interp.offset, options.mirrored);
    ws.orderBuf[i] = i;
    ws.dist[i] = drawDist;
    ws.off[i] = interp.offset;
    ws.x[i] = pt.x;
    ws.y[i] = pt.y;
    ws.angle[i] = pt.angle;
    ws.bend[i] = pt.bend ? 1 : 0;
    ws.speed[i] = loadPullBack > 0.1 ? 26 : runner.speed;
  }

  // Insertion sort back-to-front by screen Y with zero heap allocations
  for (let i = 1; i < count; i += 1) {
    const key = ws.orderBuf[i] ?? 0;
    const keyY = ws.y[key] ?? 0;
    let j = i - 1;
    while (j >= 0) {
      const prevIdx = ws.orderBuf[j] ?? 0;
      if ((ws.y[prevIdx] ?? 0) <= keyY) break;
      ws.orderBuf[j + 1] = prevIdx;
      j -= 1;
    }
    ws.orderBuf[j + 1] = key;
  }

  return count;
}

function drawSceneLayers(
  ctx: CanvasRenderingContext2D,
  state: RaceState,
  options: DrawFrameOptions,
  workspace: DrawWorkspace,
  count: number,
): void {
  const highContrast = Boolean(options.highContrast);
  const motionScale = options.motionScale ?? 1;

  const gateAlpha =
    state.phase === 'gate'
      ? 1
      : state.phase === 'run' && state.time < GATE_FADE_END_TIME
        ? 1 - state.time / GATE_FADE_END_TIME
        : 0;
  if (gateAlpha > 0) {
    drawStartingGate(ctx, options.mirrored, count, gateAlpha, highContrast);
  }

  for (let k = 0; k < count; k += 1) {
    const idx = workspace.orderBuf[k] ?? 0;
    drawHoofSpray(
      ctx,
      workspace.x[idx] ?? 0,
      workspace.y[idx] ?? 0,
      workspace.angle[idx] ?? 0,
      workspace.dist[idx] ?? 0,
      (workspace.speed[idx] ?? 0) * motionScale,
      idx,
      options.surface,
      highContrast,
    );
  }

  for (let k = 0; k < count; k += 1) {
    const idx = workspace.orderBuf[k] ?? 0;
    const runner = state.runners[idx];
    const visual = options.runners[idx];
    if (!runner || !visual) continue;
    const speed = workspace.speed[idx] ?? 0;
    const distance = workspace.dist[idx] ?? 0;
    const speedFactor = Math.min(1, Math.max(0, speed / 72)) * motionScale;
    drawHorseGlyph(ctx, {
      x: workspace.x[idx] ?? 0,
      y: workspace.y[idx] ?? 0,
      angle: workspace.angle[idx] ?? 0,
      distance,
      speed,
      stridePhase: computeStridePhase(distance, runner.phase),
      bank: computeBendBank(distance, options.mirrored, speedFactor),
      finished: runner.finished,
      index: idx,
      gate: runner.gate,
      country: options.country,
      visual,
      highContrast,
      motionScale,
    });
  }

  // Separate pass after all horses so badges are never obscured by bodies/silks
  const badgeDims = computeBadgeLayout(workspace, count, Boolean(options.compactBadges));
  drawNumberBadges(ctx, state, options, workspace, count, badgeDims);
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  state: RaceState,
  options: DrawFrameOptions,
  workspace: DrawWorkspace,
): void {
  const canvas = ctx.canvas;
  const w = canvas ? canvas.width : VIEWBOX_WIDTH;
  const h = canvas ? canvas.height : VIEWBOX_HEIGHT;
  if (w <= 0 || h <= 0) return;

  const scaleX = w / VIEWBOX_WIDTH;
  const scaleY = h / VIEWBOX_HEIGHT;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.setTransform(scaleX, 0, 0, scaleY, -VIEWBOX_X * scaleX, -VIEWBOX_Y * scaleY);

  const count = populateWorkspace(state, options, workspace);
  drawSceneLayers(ctx, state, options, workspace, count);
}
