import { RUNNER_COLORS, type RaceCountry } from '../palette';
import { computeFourBeatLegs, computeHeadNod, computeSprintCrouch } from './gait';
import type { DrawRunnerVisual } from './types';

export const HORSE_BASE_SCALE = 1.34;

export interface HorseGlyphParams {
  x: number;
  y: number;
  angle: number;
  distance: number;
  speed: number;
  stridePhase: number;
  bank: number;
  finished: boolean;
  index: number;
  gate: number;
  country: RaceCountry;
  visual: DrawRunnerVisual;
  highContrast: boolean;
  motionScale?: number;
}

function drawFourBeatLegs(
  ctx: CanvasRenderingContext2D,
  stridePhase: number,
  speedFactor: number,
  coat: string,
): void {
  const legs = computeFourBeatLegs(stridePhase, speedFactor);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#23150E';
  ctx.lineWidth = 1.85;
  ctx.beginPath();
  ctx.moveTo(-8.2, -2.35);
  ctx.lineTo(-10.2 + legs.hindLeft * 5.0, -3.55);
  ctx.moveTo(-8.2, 2.35);
  ctx.lineTo(-10.2 + legs.hindRight * 5.0, 3.55);
  ctx.moveTo(7.4, -2.25);
  ctx.lineTo(10.6 + legs.foreLeft * 5.2, -3.45);
  ctx.moveTo(7.4, 2.25);
  ctx.lineTo(10.6 + legs.foreRight * 5.2, 3.45);
  ctx.stroke();

  ctx.strokeStyle = coat;
  ctx.lineWidth = 0.78;
  ctx.beginPath();
  ctx.moveTo(-8.2, -2.35);
  ctx.lineTo(-9.4 + legs.hindLeft * 2.8, -3.0);
  ctx.moveTo(-8.2, 2.35);
  ctx.lineTo(-9.4 + legs.hindRight * 2.8, 3.0);
  ctx.moveTo(7.4, -2.25);
  ctx.lineTo(9.1 + legs.foreLeft * 2.9, -2.9);
  ctx.moveTo(7.4, 2.25);
  ctx.lineTo(9.1 + legs.foreRight * 2.9, 2.9);
  ctx.stroke();
}

function drawHorseBody(
  ctx: CanvasRenderingContext2D,
  coat: string,
  stridePhase: number,
  speedFactor: number,
): void {
  const nod = computeHeadNod(stridePhase, speedFactor) * 1.3;
  const tailSway = Math.cos(stridePhase) * 1.9 * speedFactor;

  ctx.strokeStyle = '#1E120C';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-11.4, 0);
  ctx.quadraticCurveTo(-15.0, tailSway * 0.5, -18.2, tailSway);
  ctx.stroke();

  // Barrel half-width ~3.2 -> rendered ~8.6px full width, staying inside SAFE_LAT_CRIT (8.65)
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(-11.8, 0);
  ctx.bezierCurveTo(-11.8, -4.4, -3.8, -3.6, 2.4, -3.35);
  ctx.bezierCurveTo(7.8, -3.45, 11.0, -2.4, 15.0 + nod, -1.7);
  ctx.lineTo(21.4 + nod * 1.45, -1.2);
  ctx.quadraticCurveTo(23.5 + nod * 1.45, 0, 21.4 + nod * 1.45, 1.2);
  ctx.lineTo(15.0 + nod, 1.7);
  ctx.bezierCurveTo(11.0, 2.4, 7.8, 3.45, 2.4, 3.35);
  ctx.bezierCurveTo(-3.8, 3.6, -11.8, 4.4, -11.8, 0);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1E120C';
  ctx.beginPath();
  ctx.ellipse(18.2 + nod * 1.2, -1.7, 1.35, 0.65, -0.35, 0, Math.PI * 2);
  ctx.ellipse(18.2 + nod * 1.2, 1.7, 1.35, 0.65, 0.35, 0, Math.PI * 2);
  ctx.fill();
}

function drawSilkMotif(
  ctx: CanvasRenderingContext2D,
  visual: DrawRunnerVisual,
  cx: number,
  ink: string,
): void {
  ctx.fillStyle = visual.silkColorA;
  ctx.beginPath();
  ctx.ellipse(cx, 0, 5.4, 3.85, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = visual.silkColorB;
  if (visual.silkPattern === 'chevron') {
    ctx.beginPath();
    ctx.moveTo(cx - 2.0, -3.0);
    ctx.lineTo(cx + 2.2, 0);
    ctx.lineTo(cx - 2.0, 3.0);
    ctx.lineTo(cx - 0.1, 3.0);
    ctx.lineTo(cx + 4.0, 0);
    ctx.lineTo(cx - 0.1, -3.0);
    ctx.closePath();
    ctx.fill();
  } else if (visual.silkPattern === 'hoop') {
    ctx.fillRect(cx - 1.7, -3.35, 3.4, 6.7);
  } else if (visual.silkPattern === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(cx, -3.0);
    ctx.lineTo(cx + 3.6, 0);
    ctx.lineTo(cx, 3.0);
    ctx.lineTo(cx - 3.6, 0);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(cx - 1.6, -1.2, 1.2, 0, Math.PI * 2);
    ctx.arc(cx + 1.6, 1.2, 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.78;
  ctx.beginPath();
  ctx.ellipse(cx, 0, 5.4, 3.85, 0, 0, Math.PI * 2);
  ctx.stroke();
}

function drawJockey(
  ctx: CanvasRenderingContext2D,
  params: HorseGlyphParams,
  speedFactor: number,
  ink: string,
): void {
  const { country, distance, finished, gate, stridePhase, visual } = params;
  const crouch = computeSprintCrouch(distance, finished);
  const nod = computeHeadNod(stridePhase, speedFactor);
  const jockeyX = 0.6 + crouch * 2.8 - nod * 0.55;
  const armReach = 9.4 + crouch * 2.6;
  const jpPair = RUNNER_COLORS.JP[gate % RUNNER_COLORS.JP.length] ?? ['#FFFFFF', ink];
  const capFill = country === 'JP' ? jpPair[0] : visual.silkColorB;

  drawSilkMotif(ctx, visual, jockeyX, ink);

  ctx.strokeStyle = visual.silkColorA;
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(jockeyX + 2.3, -2.9);
  ctx.lineTo(armReach, -1.35);
  ctx.moveTo(jockeyX + 2.3, 2.9);
  ctx.lineTo(armReach, 1.35);
  ctx.stroke();

  const capX = jockeyX + 3.1 + crouch * 1.35;
  ctx.fillStyle = capFill;
  ctx.beginPath();
  ctx.arc(capX, 0, country === 'JP' ? 3.25 : 2.65, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = country === 'JP' ? 1.1 : 0.78;
  ctx.stroke();
}

export function drawHorseGlyph(
  ctx: CanvasRenderingContext2D,
  params: HorseGlyphParams,
): void {
  const { angle, bank, highContrast, motionScale = 1, speed, stridePhase, visual, x, y } = params;
  const speedFactor = Math.min(1, Math.max(0, speed / 72)) * Math.max(0, Math.min(1, motionScale));
  const stretch = HORSE_BASE_SCALE + 0.05 * speedFactor * Math.sin(stridePhase);
  const ink = highContrast ? '#000000' : '#0D3323';

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  if (!highContrast) {
    ctx.fillStyle = 'rgba(13, 51, 35, 0.14)';
    ctx.beginPath();
    ctx.ellipse(3.5, 3.6 + bank * 0.8, 19.5, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (Math.abs(bank) > 0.001) {
    ctx.transform(1, 0, bank * 0.15, 1 - Math.abs(bank) * 0.07, 0, bank * 2.1);
  }
  ctx.scale(stretch, HORSE_BASE_SCALE);

  drawFourBeatLegs(ctx, stridePhase, speedFactor, visual.coat);
  drawHorseBody(ctx, visual.coat, stridePhase, speedFactor);
  drawJockey(ctx, params, speedFactor, ink);

  ctx.restore();
}
