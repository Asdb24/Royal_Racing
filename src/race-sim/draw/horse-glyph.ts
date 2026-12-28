import { RUNNER_COLORS, type RaceCountry } from '../palette';
import { computeFourBeatLegs, computeHeadNod, computeSprintCrouch } from './gait';
import type { DrawRunnerVisual } from './types';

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

function drawFourBeatLegs(
  ctx: CanvasRenderingContext2D,
  stridePhase: number,
  speedFactor: number,
  coat: string,
): void {
  const legs = computeFourBeatLegs(stridePhase, speedFactor);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#23150E';
  ctx.lineWidth = 2.05;
  ctx.beginPath();
  ctx.moveTo(-9, -3.1);
  ctx.lineTo(-11.5 + legs.hindLeft * 5.8, -4.6);
  ctx.moveTo(-9, 3.1);
  ctx.lineTo(-11.5 + legs.hindRight * 5.8, 4.6);
  ctx.moveTo(8, -3.0);
  ctx.lineTo(11.8 + legs.foreLeft * 6.0, -4.5);
  ctx.moveTo(8, 3.0);
  ctx.lineTo(11.8 + legs.foreRight * 6.0, 4.5);
  ctx.stroke();

  ctx.strokeStyle = coat;
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(-9, -3.1);
  ctx.lineTo(-10.5 + legs.hindLeft * 3.1, -3.9);
  ctx.moveTo(-9, 3.1);
  ctx.lineTo(-10.5 + legs.hindRight * 3.1, 3.9);
  ctx.moveTo(8, -3.0);
  ctx.lineTo(10.0 + legs.foreLeft * 3.2, -3.8);
  ctx.moveTo(8, 3.0);
  ctx.lineTo(10.0 + legs.foreRight * 3.2, 3.8);
  ctx.stroke();
}

function drawHorseBody(
  ctx: CanvasRenderingContext2D,
  coat: string,
  stridePhase: number,
  speedFactor: number,
): void {
  const nod = computeHeadNod(stridePhase, speedFactor) * 1.45;
  const tailSway = Math.cos(stridePhase) * 2.2 * speedFactor;

  ctx.strokeStyle = '#1E120C';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-12.5, 0);
  ctx.quadraticCurveTo(-16.5, tailSway * 0.5, -20.5, tailSway);
  ctx.stroke();

  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(-13.5, 0);
  ctx.bezierCurveTo(-13.5, -6.2, -4, -5.2, 2.5, -5.0);
  ctx.bezierCurveTo(8.5, -5.2, 12, -3.4, 16.5 + nod, -2.2);
  ctx.lineTo(24.0 + nod * 1.65, -1.6);
  ctx.quadraticCurveTo(26.5 + nod * 1.65, 0, 24.0 + nod * 1.65, 1.6);
  ctx.lineTo(16.5 + nod, 2.2);
  ctx.bezierCurveTo(12, 3.4, 8.5, 5.2, 2.5, 5.0);
  ctx.bezierCurveTo(-4, 5.2, -13.5, 6.2, -13.5, 0);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#1E120C';
  ctx.beginPath();
  ctx.ellipse(20.5 + nod * 1.35, -2.2, 1.5, 0.75, -0.35, 0, Math.PI * 2);
  ctx.ellipse(20.5 + nod * 1.35, 2.2, 1.5, 0.75, 0.35, 0, Math.PI * 2);
  ctx.fill();
}

const DIGIT_LABELS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

function drawSilkMotif(
  ctx: CanvasRenderingContext2D,
  visual: DrawRunnerVisual,
  cx: number,
  ink: string,
): void {
  ctx.fillStyle = visual.silkColorA;
  ctx.beginPath();
  ctx.ellipse(cx, 0, 5.8, 4.7, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = visual.silkColorB;
  if (visual.silkPattern === 'chevron') {
    ctx.beginPath();
    ctx.moveTo(cx - 2.2, -3.7);
    ctx.lineTo(cx + 2.4, 0);
    ctx.lineTo(cx - 2.2, 3.7);
    ctx.lineTo(cx - 0.1, 3.7);
    ctx.lineTo(cx + 4.3, 0);
    ctx.lineTo(cx - 0.1, -3.7);
    ctx.closePath();
    ctx.fill();
  } else if (visual.silkPattern === 'hoop') {
    ctx.fillRect(cx - 1.9, -4.1, 3.8, 8.2);
  } else if (visual.silkPattern === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(cx, -3.7);
    ctx.lineTo(cx + 3.9, 0);
    ctx.lineTo(cx, 3.7);
    ctx.lineTo(cx - 3.9, 0);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(cx - 1.7, -1.4, 1.35, 0, Math.PI * 2);
    ctx.arc(cx + 1.7, 1.4, 1.35, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.ellipse(cx, 0, 5.8, 4.7, 0, 0, Math.PI * 2);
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
  const jockeyX = -1.2 + crouch * 3.1 - nod * 0.65;
  const armReach = 8.4 + crouch * 3.0;
  const jpPair = RUNNER_COLORS.JP[gate % RUNNER_COLORS.JP.length] ?? ['#FFFFFF', ink];
  const capFill = country === 'JP' ? jpPair[0] : visual.silkColorB;

  drawSilkMotif(ctx, visual, jockeyX, ink);

  ctx.strokeStyle = visual.silkColorA;
  ctx.lineWidth = 2.25;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(jockeyX + 2.4, -3.5);
  ctx.lineTo(armReach, -1.6);
  ctx.moveTo(jockeyX + 2.4, 3.5);
  ctx.lineTo(armReach, 1.6);
  ctx.stroke();

  const capX = jockeyX + 2.8 + crouch * 1.6;
  ctx.fillStyle = capFill;
  ctx.beginPath();
  ctx.arc(capX, 0, country === 'JP' ? 3.7 : 3.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = country === 'JP' ? 1.2 : 0.85;
  ctx.stroke();
}

function drawUprightNumberBadge(
  ctx: CanvasRenderingContext2D,
  params: HorseGlyphParams,
  ink: string,
): void {
  const { angle, bank, country, index, visual, x, y } = params;
  const usPair = RUNNER_COLORS.US[index % RUNNER_COLORS.US.length] ?? ['#1B3FD6', '#FFFFFF'];
  const clothFill = country === 'US' ? usPair[0] : '#FFFFFF';
  const clothInk = country === 'US' ? usPair[1] : ink;
  const bx = x + Math.cos(angle) * -8.5;
  const by = y + Math.sin(angle) * -8.5 + bank * 1.8;
  const label = DIGIT_LABELS[visual.number] ?? String(visual.number);

  ctx.save();
  ctx.translate(bx, by);
  traceRoundedRect(ctx, -7.2, -6.5, 14.4, 13.0, 2.5);
  ctx.fillStyle = clothFill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = clothInk;
  ctx.font = '700 10.8px "Familjen Grotesk", ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 0.5);
  ctx.restore();
}

export function drawHorseGlyph(
  ctx: CanvasRenderingContext2D,
  params: HorseGlyphParams,
): void {
  const { angle, bank, highContrast, speed, stridePhase, visual, x, y } = params;
  const speedFactor = Math.min(1, Math.max(0, speed / 72));
  const stretch = 1.14 + 0.055 * speedFactor * Math.sin(stridePhase);
  const ink = highContrast ? '#000000' : '#0D3323';

  ctx.save();
  ctx.translate(x, y);

  if (!highContrast) {
    ctx.save();
    ctx.translate(2.6 - bank * 1.4, 4.1 + Math.abs(bank) * 0.8);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(13, 51, 35, 0.09)';
    ctx.beginPath();
    ctx.ellipse(1.5, 0, 21.5, 7.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(13, 51, 35, 0.17)';
    ctx.beginPath();
    ctx.ellipse(2.0, 0, 17.5, 5.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.rotate(angle);
  if (Math.abs(bank) > 0.001) {
    ctx.transform(1, 0, bank * 0.16, 1 - Math.abs(bank) * 0.08, 0, bank * 2.4);
  }
  ctx.scale(stretch, 1.14);

  drawFourBeatLegs(ctx, stridePhase, speedFactor, visual.coat);
  drawHorseBody(ctx, visual.coat, stridePhase, speedFactor);
  drawJockey(ctx, params, speedFactor, ink);

  ctx.restore();

  drawUprightNumberBadge(ctx, params, ink);
}
