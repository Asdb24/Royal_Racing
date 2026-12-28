import { HALF_WIDTH, START } from '../track';
import { projectTrackPoint } from './gait';

const GATE_WIDTH = HALF_WIDTH * 2 - 4;
const GATE_DEPTH = 26;

export function drawStartingGate(
  ctx: CanvasRenderingContext2D,
  mirrored: boolean,
  runnerCount: number,
  alpha: number,
  highContrast: boolean,
): void {
  if (alpha <= 0.01) return;
  const center = projectTrackPoint(START - 8, 0, mirrored);
  const stalls = Math.max(2, runnerCount);
  const stallSpan = GATE_WIDTH / stalls;
  const top = -GATE_WIDTH / 2;
  const ink = highContrast ? '#000000' : '#0D3323';
  const finish = highContrast ? '#8B0000' : '#9E1B1E';

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(center.x, center.y);
  ctx.rotate(center.angle);

  if (!highContrast) {
    ctx.fillStyle = 'rgba(13, 51, 35, 0.12)';
    ctx.fillRect(-GATE_DEPTH / 2 + 2, top + 3, GATE_DEPTH, GATE_WIDTH);
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  ctx.fillRect(-GATE_DEPTH / 2, top, GATE_DEPTH, GATE_WIDTH);
  ctx.strokeRect(-GATE_DEPTH / 2, top, GATE_DEPTH, GATE_WIDTH);

  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < stalls; i += 1) {
    const y = top + i * stallSpan;
    ctx.moveTo(-GATE_DEPTH / 2, y);
    ctx.lineTo(GATE_DEPTH / 2, y);
  }
  ctx.stroke();

  ctx.strokeStyle = finish;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(GATE_DEPTH / 2, top);
  ctx.lineTo(GATE_DEPTH / 2, top + GATE_WIDTH);
  ctx.stroke();

  ctx.restore();
}
