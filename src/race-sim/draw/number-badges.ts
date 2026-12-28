import { RUNNER_COLORS } from '../palette';
import type { RaceState } from '../race-state';
import type { DrawFrameOptions, DrawWorkspace } from './types';

export interface BadgeDimensions {
  w: number;
  h: number;
  fontSize: number;
  radius: number;
}

const DIGIT_LABELS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const FONT_COMPACT = '700 8.2px "Familjen Grotesk", ui-sans-serif, system-ui, sans-serif';
const FONT_MOBILE = '700 9.2px "Familjen Grotesk", ui-sans-serif, system-ui, sans-serif';
const ANCHOR_BACK = 16.0;
const REPULSION_ITERATIONS = 5;
const REPULSION_GAIN = 0.28;
const ANCHOR_SPRING = 0.14;
const MAX_DISP = 11.5;
const SILK_CLEAR_DIST = 11.2;
const SILK_CLEAR_DIST_SQ = SILK_CLEAR_DIST * SILK_CLEAR_DIST;

export function resolveBadgeDimensions(compact: boolean): BadgeDimensions {
  if (compact) {
    return { w: 10.6, h: 9.4, fontSize: 8.2, radius: 2.0 };
  }
  return { w: 11.8, h: 10.4, fontSize: 9.2, radius: 2.2 };
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function accumulateRepulsion(
  ws: DrawWorkspace,
  count: number,
  padX: number,
  padY: number,
): boolean {
  for (let i = 0; i < count; i += 1) {
    ws.badgeFx[i] = 0;
    ws.badgeFy[i] = 0;
  }
  const invPadX = 1 / padX;
  const invPadY = 1 / padY;
  let anyOverlap = false;
  for (let i = 0; i < count; i += 1) {
    const xi = ws.badgeX[i] ?? 0;
    const yi = ws.badgeY[i] ?? 0;
    for (let j = i + 1; j < count; j += 1) {
      const ux = (xi - (ws.badgeX[j] ?? 0)) * invPadX;
      const uy = (yi - (ws.badgeY[j] ?? 0)) * invPadY;
      const dSq = ux * ux + uy * uy;
      if (dSq >= 1) continue;
      anyOverlap = true;
      const d = Math.sqrt(dSq);
      const push = (1 - d) * REPULSION_GAIN;
      const nx = d > 1e-4 ? ux / d : 0;
      const ny = d > 1e-4 ? uy / d : -1;
      const fx = nx * padX * push;
      const fy = ny * padY * push;
      ws.badgeFx[i] = (ws.badgeFx[i] ?? 0) + fx;
      ws.badgeFy[i] = (ws.badgeFy[i] ?? 0) + fy;
      ws.badgeFx[j] = (ws.badgeFx[j] ?? 0) - fx;
      ws.badgeFy[j] = (ws.badgeFy[j] ?? 0) - fy;
    }
  }
  return anyOverlap;
}

function applyBadgeStep(ws: DrawWorkspace, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const ax = ws.badgeAx[i] ?? 0;
    const ay = ws.badgeAy[i] ?? 0;
    let nx = (ws.badgeX[i] ?? ax) + (ws.badgeFx[i] ?? 0) + (ax - (ws.badgeX[i] ?? ax)) * ANCHOR_SPRING;
    let ny = (ws.badgeY[i] ?? ay) + (ws.badgeFy[i] ?? 0) + (ay - (ws.badgeY[i] ?? ay)) * ANCHOR_SPRING;

    // Keep badge behind its own jockey silk center
    const ang = ws.angle[i] ?? 0;
    const sx = (ws.x[i] ?? ax) + Math.cos(ang) * 2.5;
    const sy = (ws.y[i] ?? ay) + Math.sin(ang) * 2.5;
    const sdx = nx - sx;
    const sdy = ny - sy;
    const sDistSq = sdx * sdx + sdy * sdy;
    if (sDistSq < SILK_CLEAR_DIST_SQ) {
      if (sDistSq > 1e-8) {
        const sScale = SILK_CLEAR_DIST / Math.sqrt(sDistSq);
        nx = sx + sdx * sScale;
        ny = sy + sdy * sScale;
      } else {
        nx = ax;
        ny = ay;
      }
    }

    // Softly bound displacement from anchor with zero discontinuity
    const ox = nx - ax;
    const oy = ny - ay;
    const rSq = ox * ox + oy * oy;
    if (rSq > 1e-8) {
      const r = Math.sqrt(rSq);
      const clampedR = MAX_DISP * (r / (r + MAX_DISP * 0.45));
      if (clampedR < r) {
        const scale = clampedR / r;
        nx = ax + ox * scale;
        ny = ay + oy * scale;
      }
    }

    ws.badgeX[i] = nx;
    ws.badgeY[i] = ny;
  }
}

export function computeBadgeLayout(
  ws: DrawWorkspace,
  count: number,
  compact: boolean,
): BadgeDimensions {
  const dims = resolveBadgeDimensions(compact);
  ws.badgeW = dims.w;
  ws.badgeH = dims.h;

  for (let i = 0; i < count; i += 1) {
    const angle = ws.angle[i] ?? 0;
    const ax = (ws.x[i] ?? 0) - Math.cos(angle) * ANCHOR_BACK;
    const ay = (ws.y[i] ?? 0) - Math.sin(angle) * ANCHOR_BACK;
    ws.badgeAx[i] = ax;
    ws.badgeAy[i] = ay;
    ws.badgeX[i] = ax;
    ws.badgeY[i] = ay;
  }

  const padX = dims.w + 0.8;
  const padY = dims.h + 0.8;
  for (let iter = 0; iter < REPULSION_ITERATIONS; iter += 1) {
    if (!accumulateRepulsion(ws, count, padX, padY) && iter === 0) break;
    applyBadgeStep(ws, count);
  }

  return dims;
}

export function drawNumberBadges(
  ctx: CanvasRenderingContext2D,
  state: RaceState,
  options: DrawFrameOptions,
  ws: DrawWorkspace,
  count: number,
  dims: BadgeDimensions,
): void {
  const highContrast = Boolean(options.highContrast);
  const ink = highContrast ? '#000000' : '#0D3323';
  const halfW = dims.w / 2;
  const halfH = dims.h / 2;
  const isUS = options.country === 'US';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = options.compactBadges ? FONT_COMPACT : FONT_MOBILE;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.05;

  for (let k = 0; k < count; k += 1) {
    const idx = ws.orderBuf[k] ?? 0;
    const runner = state.runners[idx];
    const visual = options.runners[idx];
    if (!runner || !visual) continue;

    const usPair = RUNNER_COLORS.US[idx % RUNNER_COLORS.US.length] ?? ['#1B3FD6', '#FFFFFF'];
    const bx = ws.badgeX[idx] ?? 0;
    const by = ws.badgeY[idx] ?? 0;
    const label = DIGIT_LABELS[visual.number] ?? String(visual.number);

    traceRoundedRect(ctx, bx - halfW, by - halfH, dims.w, dims.h, dims.radius);
    ctx.fillStyle = highContrast ? '#000000' : isUS ? usPair[0] : '#FFFFFF';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = highContrast ? '#FFFFFF' : isUS ? usPair[1] : ink;
    ctx.fillText(label, bx, by + 0.45);
  }
}
