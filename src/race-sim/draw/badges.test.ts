import { describe, expect, it } from 'vitest';
import {
  COATS,
  FINISH,
  RUNNER_COLORS,
  advanceRace,
  createRace,
  interpolatedRunner,
  type RaceState,
} from '../index';
import {
  HORSE_BASE_SCALE,
  computeBadgeLayout,
  createDrawWorkspace,
  drawFrame,
  projectTrackPoint,
  resolveBadgeDimensions,
  type DrawFrameOptions,
  type DrawRunnerVisual,
} from './index';

function buildRunners(country: 'US' | 'JP'): DrawRunnerVisual[] {
  const patterns = ['chevron', 'hoop', 'diamond', 'spot'] as const;
  return Array.from({ length: 8 }, (_, i) => {
    const pair = RUNNER_COLORS[country][i] ?? ['#111111', '#FFFFFF'];
    return {
      coat: COATS[i % COATS.length] ?? '#6A3A1F',
      silkPattern: patterns[i % patterns.length] ?? 'chevron',
      silkColorA: pair[0],
      silkColorB: pair[1],
      number: i + 1,
    };
  });
}

function populateForLayout(
  state: RaceState,
  mirrored: boolean,
  ws: ReturnType<typeof createDrawWorkspace>,
): number {
  const count = state.runners.length;
  for (let i = 0; i < count; i += 1) {
    const r = state.runners[i]!;
    const interp = interpolatedRunner(state, i);
    const pt = projectTrackPoint(interp.distance, interp.offset, mirrored);
    ws.orderBuf[i] = i;
    ws.dist[i] = interp.distance;
    ws.off[i] = interp.offset;
    ws.x[i] = pt.x;
    ws.y[i] = pt.y;
    ws.angle[i] = pt.angle;
    ws.bend[i] = pt.bend ? 1 : 0;
    ws.speed[i] = r.speed;
  }
  return count;
}

function overlapRatio(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  w: number,
  h: number,
): number {
  const ox = Math.max(0, w - Math.abs(ax - bx));
  const oy = Math.max(0, h - Math.abs(ay - by));
  return (ox * oy) / (w * h);
}

function makeOrderRecordingContext() {
  const events: string[] = [];
  let fillStyle = '#000000';
  let strokeStyle = '#000000';
  const noop = () => {};
  const ctx: Record<string, unknown> = {
    get fillStyle() { return fillStyle; },
    set fillStyle(val: string) { fillStyle = val; },
    get strokeStyle() { return strokeStyle; },
    set strokeStyle(val: string) { strokeStyle = val; },
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: () => { events.push('horse-body'); },
    ellipse: () => { events.push('horse-ellipse'); },
    arc: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: (text: string) => { events.push(`badge:${text}`); },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, events };
}

describe('badge sizing, horse scale, and pass order', () => {
  it('scales horses up by 15% to 25% over the original 1.14 scale', () => {
    expect(HORSE_BASE_SCALE).toBeGreaterThanOrEqual(1.14 * 1.15);
    expect(HORSE_BASE_SCALE).toBeLessThanOrEqual(1.14 * 1.25);
  });

  it('uses smaller badges on desktop (compact) than mobile', () => {
    const desktop = resolveBadgeDimensions(true);
    const mobile = resolveBadgeDimensions(false);
    expect(desktop.w).toBeLessThan(mobile.w);
    expect(desktop.h).toBeLessThan(mobile.h);
    expect(desktop.fontSize).toBeLessThan(mobile.fontSize);
  });

  it('draws all 8 number badges in a separate pass after all horses', () => {
    const state = createRace(20270501, 8);
    advanceRace(state, 10);
    const ws = createDrawWorkspace(8);
    const rec = makeOrderRecordingContext();
    const options: DrawFrameOptions = {
      surface: 'dirt',
      country: 'US',
      mirrored: false,
      runners: buildRunners('US'),
      compactBadges: true,
    };
    drawFrame(rec.ctx, state, options, ws);

    const lastHorseOp = Math.max(
      rec.events.lastIndexOf('horse-body'),
      rec.events.lastIndexOf('horse-ellipse'),
    );
    const badgeIndices = rec.events
      .map((e, i) => (e.startsWith('badge:') ? i : -1))
      .filter((i) => i >= 0);

    expect(lastHorseOp).toBeGreaterThan(-1);
    expect(badgeIndices).toHaveLength(8);
    for (const bi of badgeIndices) {
      expect(bi).toBeGreaterThan(lastHorseOp);
    }
  });
});

function runBadgeMetrics(seed: number, mirrored: boolean, compact: boolean) {
  const state = createRace(seed, 8);
  const ws = createDrawWorkspace(8);
  const dims = resolveBadgeDimensions(compact);
  const prevDispX = new Float64Array(8);
  const prevDispY = new Float64Array(8);
  const prevAx = new Float64Array(8);
  const prevAy = new Float64Array(8);
  let hasPrev = false;
  let maxOverlap = 0;
  let maxDispDelta = 0;
  let maxJumpOverAnchor = 0;

  for (let frame = 0; frame < 60 * 55; frame += 1) {
    const count = populateForLayout(state, mirrored, ws);
    computeBadgeLayout(ws, count, compact);
    for (let i = 0; i < count; i += 1) {
      const ax = ws.badgeAx[i] ?? 0;
      const ay = ws.badgeAy[i] ?? 0;
      const bx = ws.badgeX[i] ?? 0;
      const by = ws.badgeY[i] ?? 0;
      const dx = bx - ax;
      const dy = by - ay;
      if (hasPrev) {
        const dispDelta = Math.hypot(dx - (prevDispX[i] ?? 0), dy - (prevDispY[i] ?? 0));
        const anchorDelta = Math.hypot(ax - (prevAx[i] ?? 0), ay - (prevAy[i] ?? 0));
        const totalDelta = Math.hypot(bx - ((prevAx[i] ?? 0) + (prevDispX[i] ?? 0)), by - ((prevAy[i] ?? 0) + (prevDispY[i] ?? 0)));
        if (dispDelta > maxDispDelta) maxDispDelta = dispDelta;
        if (totalDelta - anchorDelta > maxJumpOverAnchor) maxJumpOverAnchor = totalDelta - anchorDelta;
      }
      prevDispX[i] = dx;
      prevDispY[i] = dy;
      prevAx[i] = ax;
      prevAy[i] = ay;

      const angle = ws.angle[i] ?? 0;
      const silkX = (ws.x[i] ?? 0) + Math.cos(angle) * 2.5;
      const silkY = (ws.y[i] ?? 0) + Math.sin(angle) * 2.5;
      const nearX = Math.max(bx - dims.w / 2, Math.min(silkX, bx + dims.w / 2));
      const nearY = Math.max(by - dims.h / 2, Math.min(silkY, by + dims.h / 2));
      expect(Math.hypot(silkX - nearX, silkY - nearY), `silk clear seed=${seed} f=${frame} i=${i}`).toBeGreaterThanOrEqual(4.0);

      for (let j = i + 1; j < count; j += 1) {
        const ratio = overlapRatio(bx, by, ws.badgeX[j] ?? 0, ws.badgeY[j] ?? 0, dims.w, dims.h);
        if (ratio > maxOverlap) maxOverlap = ratio;
      }
    }
    hasPrev = true;
    if (Math.max(...state.runners.map((r) => r.distance)) > FINISH + 100) break;
    advanceRace(state, 1 / 60);
  }
  return { maxOverlap, maxDispDelta, maxJumpOverAnchor };
}

describe('badge separation and smoothness', () => {
  const cases = [
    { seed: 20270501, mirrored: false, compact: true },
    { seed: 20270530, mirrored: true, compact: true },
    { seed: 42, mirrored: false, compact: false },
    { seed: 99, mirrored: true, compact: false },
    { seed: 1234, mirrored: false, compact: true },
  ] as const;

  for (const tc of cases) {
    it(`keeps overlap <= 40%, repulsion delta <= 2px, and silks clear (seed=${tc.seed}, mirrored=${tc.mirrored}, compact=${tc.compact})`, () => {
      const m = runBadgeMetrics(tc.seed, tc.mirrored, tc.compact);
      expect(m.maxOverlap, `maxOverlap=${m.maxOverlap.toFixed(3)}`).toBeLessThanOrEqual(0.4);
      expect(m.maxDispDelta, `maxDispDelta=${m.maxDispDelta.toFixed(3)}`).toBeLessThanOrEqual(2.0);
      expect(m.maxJumpOverAnchor, `maxJumpOverAnchor=${m.maxJumpOverAnchor.toFixed(3)}`).toBeLessThanOrEqual(2.0);
    });
  }
});
