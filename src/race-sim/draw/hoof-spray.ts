import { SURFACES, type RaceSurface } from '../palette';

const STEP_SIZE = 11;
const MIN_SPRAY_SPEED = 18;
const PUFF_COUNT = 4;
const ALPHA_LEVELS = 35;

const DIRT_STYLES = Array.from(
  { length: ALPHA_LEVELS + 1 },
  (_, i) => `rgba(${SURFACES.dirt.dust},${(i / 100).toFixed(2)})`,
);
const TURF_DIRT_STYLES = Array.from(
  { length: ALPHA_LEVELS + 1 },
  (_, i) => `rgba(${SURFACES.turf.dust},${(i / 100).toFixed(2)})`,
);
const TURF_GRASS_STYLES = Array.from(
  { length: ALPHA_LEVELS + 1 },
  (_, i) => `rgba(60,110,48,${(i / 100).toFixed(2)})`,
);

function hashFraction(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function alphaStyle(table: readonly string[], alpha: number): string {
  const idx = Math.max(0, Math.min(ALPHA_LEVELS, Math.round(alpha * 100)));
  return table[idx] ?? table[0] ?? 'rgba(0,0,0,0)';
}

export function drawHoofSpray(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  distance: number,
  speed: number,
  runnerIndex: number,
  surface: RaceSurface,
  highContrast: boolean,
): void {
  if (highContrast || speed <= MIN_SPRAY_SPEED) return;

  const intensity = Math.min(1, (speed - MIN_SPRAY_SPEED) / 70);
  const baseStep = Math.floor(distance / STEP_SIZE);
  const progress = (distance % STEP_SIZE) / STEP_SIZE;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  for (let i = 0; i < PUFF_COUNT; i += 1) {
    const hSeed = (baseStep - i) * 19 + runnerIndex * 7 + i * 3;
    const jitterY = (hashFraction(hSeed) - 0.5) * 9;
    const driftBack = 10 + i * 6.5 + progress * 9 + hashFraction(hSeed + 1) * 4;
    const age = (i + progress) / PUFF_COUNT;
    const alpha = (1 - age) * (surface === 'dirt' ? 0.34 : 0.24) * intensity;
    if (alpha <= 0.01) continue;

    if (surface === 'dirt') {
      const rx = 2.4 + age * 4.2;
      const ry = 1.6 + age * 2.4;
      ctx.fillStyle = alphaStyle(DIRT_STYLES, alpha);
      ctx.beginPath();
      ctx.ellipse(-driftBack, jitterY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const isGrass = i % 2 === 0;
      ctx.fillStyle = isGrass
        ? alphaStyle(TURF_GRASS_STYLES, alpha * 1.15)
        : alphaStyle(TURF_DIRT_STYLES, alpha);
      const size = 1.6 + (1 - age) * 1.4;
      ctx.beginPath();
      ctx.ellipse(-driftBack, jitterY, size * 1.5, size * 0.75, jitterY * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}
