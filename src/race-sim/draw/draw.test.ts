import { describe, expect, it } from 'vitest';
import {
  COATS,
  FINISH,
  RUNNER_COLORS,
  START,
  advanceRace,
  createRace,
  slowMotion,
  type RaceState,
} from '../index';
import {
  computeBendBank,
  computeFourBeatLegs,
  computeHeadNod,
  computeSprintCrouch,
  computeStridePhase,
  createDrawWorkspace,
  drawFrame,
  projectTrackPoint,
  resolveCanvasSize,
  type DrawFrameOptions,
  type DrawRunnerVisual,
} from './index';

const CANVAS_METHODS = [
  'save', 'restore', 'beginPath', 'closePath', 'moveTo', 'lineTo',
  'quadraticCurveTo', 'bezierCurveTo', 'ellipse', 'arc', 'rect',
  'fill', 'stroke', 'clip', 'translate', 'rotate', 'scale',
  'transform', 'setTransform', 'clearRect', 'fillRect', 'strokeRect',
] as const;

function buildTestRunners(country: 'US' | 'JP'): DrawRunnerVisual[] {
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

function roundNum(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function makeRecordingContext() {
  const ops: string[] = [];
  const fills: string[] = [];
  const texts: string[] = [];
  let fillStyle = '#000000';
  let strokeStyle = '#000000';

  const ctx: Record<string, unknown> = {
    get fillStyle() { return fillStyle; },
    set fillStyle(val: string) { fillStyle = val; fills.push(val); ops.push(`fillStyle=${val}`); },
    get strokeStyle() { return strokeStyle; },
    set strokeStyle(val: string) { strokeStyle = val; ops.push(`strokeStyle=${val}`); },
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    fillText: (text: string, x: number, y: number) => {
      texts.push(text);
      ops.push(`fillText(${text},${roundNum(x)},${roundNum(y)})`);
    },
  };
  for (const name of CANVAS_METHODS) {
    ctx[name] = (...args: unknown[]) => {
      const argStr = args.map((a) => (typeof a === 'number' ? String(roundNum(a)) : String(a))).join(',');
      ops.push(`${name}(${argStr})`);
    };
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, texts, digest: () => ops.join('|') };
}

function advanceAtRate(seed: number, hz: number, targetSeconds: number): RaceState {
  const state = createRace(seed, 8);
  const dt = 1 / hz;
  let elapsed = 0;
  while (elapsed + 1e-9 < targetSeconds) {
    const step = Math.min(dt, targetSeconds - elapsed);
    advanceRace(state, step * slowMotion(state));
    elapsed += step;
  }
  return state;
}

describe('draw kinematics', () => {
  it('caps devicePixelRatio at 2 and floors at 1', () => {
    expect(resolveCanvasSize(1016, 488, 3)).toEqual({ width: 2032, height: 976, dpr: 2 });
    expect(resolveCanvasSize(1016, 488, 1.5)).toEqual({ width: 1524, height: 732, dpr: 1.5 });
    expect(resolveCanvasSize(1016, 488, 0)).toEqual({ width: 1016, height: 488, dpr: 1 });
  });

  it('drives stride phase strictly from distance, not elapsed time', () => {
    const p1 = computeStridePhase(START + 350, 0.4);
    expect(p1).toBe(computeStridePhase(START + 350, 0.4));
    expect(computeStridePhase(START + 380, 0.4)).toBeGreaterThan(p1);
  });

  it('produces four distinct gallop leg offsets and counter-phase head nod', () => {
    const legs = computeFourBeatLegs(0.9, 1);
    const values = [legs.hindLeft, legs.hindRight, legs.foreLeft, legs.foreRight];
    expect(new Set(values.map((v) => Math.round(v * 1000))).size).toBe(4);
    expect(computeHeadNod(Math.PI / 2, 1)).toBeLessThan(0);
    expect(computeHeadNod((3 * Math.PI) / 2, 1)).toBeGreaterThan(0);
  });

  it('crouches jockey lower during the final sprint and eases after finish', () => {
    expect(computeSprintCrouch(FINISH - 1100, false)).toBe(0);
    expect(computeSprintCrouch(FINISH - 100, false)).toBeCloseTo(1, 3);
    expect(computeSprintCrouch(FINISH + 220, true)).toBeCloseTo(0, 3);
  });

  it('banks inward on bends and flips sign when mirrored for right-handed tracks', () => {
    const leftBend = computeBendBank(820, false, 1);
    expect(computeBendBank(START + 100, false, 1)).toBe(0);
    expect(leftBend).not.toBe(0);
    expect(computeBendBank(820, true, 1)).toBeCloseTo(-leftBend, 5);
  });

  it('mirrors track x and angle cleanly for right-handed courses', () => {
    const left = projectTrackPoint(300, 0, false);
    const right = projectTrackPoint(300, 0, true);
    expect(left.x + right.x).toBeCloseTo(1200, 3);
    expect(left.y).toBeCloseTo(right.y, 3);
    expect(right.angle).toBeCloseTo(Math.PI - left.angle, 5);
  });
});

describe('draw determinism', () => {
  it('renders identical draw commands for the same seed and frame', () => {
    const options: DrawFrameOptions = {
      surface: 'dirt', country: 'US', mirrored: false, runners: buildTestRunners('US'),
    };
    const ws = createDrawWorkspace(8);
    const recA = makeRecordingContext();
    const recB = makeRecordingContext();
    const recC = makeRecordingContext();
    drawFrame(recA.ctx, advanceAtRate(42, 60, 12), options, ws);
    drawFrame(recB.ctx, advanceAtRate(42, 60, 12), options, ws);
    drawFrame(recC.ctx, advanceAtRate(99, 60, 12), options, ws);
    expect(recA.digest()).toBe(recB.digest());
    expect(recA.digest()).not.toBe(recC.digest());
  });

  it('keeps 30Hz, 60Hz, and 144Hz simulations and rendered frames identical', () => {
    const options: DrawFrameOptions = {
      surface: 'turf', country: 'JP', mirrored: true, runners: buildTestRunners('JP'),
    };
    const ws = createDrawWorkspace(8);
    const r30 = makeRecordingContext();
    const r60 = makeRecordingContext();
    const r144 = makeRecordingContext();
    drawFrame(r30.ctx, advanceAtRate(1234, 30, 10), options, ws);
    drawFrame(r60.ctx, advanceAtRate(1234, 60, 10), options, ws);
    drawFrame(r144.ctx, advanceAtRate(1234, 144, 10), options, ws);
    expect(r30.digest()).toBe(r60.digest());
    expect(r60.digest()).toBe(r144.digest());

    const finish = (hz: number) => {
      const s = createRace(1234, 8);
      for (let i = 0; s.phase !== 'finished' && i < hz * 60; i += 1) {
        advanceRace(s, (1 / hz) * slowMotion(s));
      }
      return s.order;
    };
    const order60 = finish(60);
    expect(order60).toHaveLength(8);
    expect(finish(30)).toEqual(order60);
    expect(finish(144)).toEqual(order60);
  });
});

describe('draw colors and workspace reuse', () => {
  it('uses US saddlecloth colors by runner number and JP waku cap colors by gate', () => {
    const state = advanceAtRate(7, 60, 8);
    const ws = createDrawWorkspace(8);
    const neutral: DrawRunnerVisual[] = Array.from({ length: 8 }, (_, i) => ({
      coat: '#6A3A1F', silkPattern: 'chevron', silkColorA: '#223344', silkColorB: '#DDEEFF', number: i + 1,
    }));

    const usRec = makeRecordingContext();
    drawFrame(usRec.ctx, state, { surface: 'dirt', country: 'US', mirrored: false, runners: neutral }, ws);
    expect(usRec.texts.sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    for (const [fill] of RUNNER_COLORS.US) expect(usRec.fills).toContain(fill);

    const jpRec = makeRecordingContext();
    drawFrame(jpRec.ctx, state, { surface: 'turf', country: 'JP', mirrored: true, runners: neutral }, ws);
    expect(jpRec.texts.sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    for (const [fill] of RUNNER_COLORS.JP) expect(jpRec.fills).toContain(fill);
  });

  it('reuses pre-allocated workspace typed arrays without reallocating', () => {
    const ws = createDrawWorkspace(8);
    const orderRef = ws.orderBuf;
    const xRef = ws.x;
    const yRef = ws.y;
    const state = advanceAtRate(11, 60, 6);
    const rec = makeRecordingContext();
    const opts: DrawFrameOptions = {
      surface: 'dirt', country: 'US', mirrored: false, runners: buildTestRunners('US'),
    };
    drawFrame(rec.ctx, state, opts, ws);
    advanceRace(state, 1 / 60);
    drawFrame(rec.ctx, state, opts, ws);
    expect(ws.orderBuf).toBe(orderRef);
    expect(ws.x).toBe(xRef);
    expect(ws.y).toBe(yRef);
  });
});
