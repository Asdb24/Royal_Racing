import os from 'node:os';

export type Config = {
  seedBase: number;
  seedStep: number;
  kinematicsRaces: number;
  fairnessRaces: number;
  realismRaces: number;
  hzRaces: number;
  runners: number;
  workers: number;
  fairnessOnly: boolean;
  multiCounts: boolean;
};

export type Violation = {
  kind: string;
  seed: number;
  step: number;
  time: number;
  phase: string;
  detail: string;
};

export type EstimateCI = {
  mean: number;
  halfWidth: number;
  lo: number;
  hi: number;
};

// Critical chi-square values at alpha = 0.01 for degrees of freedom 1..7.
const CHI_SQ_CRITICAL_01: Record<number, number> = {
  1: 6.635,
  2: 9.21,
  3: 11.345,
  4: 13.277,
  5: 15.086,
  6: 16.812,
  7: 18.475,
};

function parseIntFlag(args: readonly string[], name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = args.find((arg) => arg.startsWith(prefix));
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.slice(prefix.length), 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid integer for --${name}: ${raw}`);
  }
  return parsed;
}

export function readConfig(): Config {
  const args = process.argv.slice(2);
  const defaultWorkers = Math.max(1, Math.min(12, os.cpus().length - 1));
  return {
    seedBase: parseIntFlag(args, 'seed-base', 100000),
    seedStep: parseIntFlag(args, 'seed-step', 7919),
    kinematicsRaces: parseIntFlag(args, 'kinematics', 600),
    fairnessRaces: parseIntFlag(args, 'fairness', 4000),
    realismRaces: parseIntFlag(args, 'realism', 400),
    hzRaces: parseIntFlag(args, 'hz-races', 40),
    runners: parseIntFlag(args, 'runners', 8),
    workers: Math.max(1, parseIntFlag(args, 'workers', defaultWorkers)),
    fairnessOnly: args.includes('--fairness-only'),
    multiCounts: args.includes('--multi-counts'),
  };
}

export function chiSquareCritical1Pct(df: number): number {
  const value = CHI_SQ_CRITICAL_01[df];
  if (value === undefined) {
    throw new RangeError(`Unsupported df for alpha=0.01 chi-square threshold: ${df}`);
  }
  return value;
}

export function meanAndCI95(sum: number, sqSum: number, n: number): EstimateCI {
  if (n <= 1) {
    const mean = n === 1 ? sum : 0;
    return { mean, halfWidth: 0, lo: mean, hi: mean };
  }
  const mean = sum / n;
  const variance = Math.max(0, (sqSum - (sum * sum) / n) / (n - 1));
  const halfWidth = 1.959964 * Math.sqrt(variance / n);
  return { mean, halfWidth, lo: mean - halfWidth, hi: mean + halfWidth };
}

export function proportionCI95(count: number, n: number): EstimateCI {
  if (n <= 0) return { mean: 0, halfWidth: 0, lo: 0, hi: 0 };
  const p = count / n;
  const halfWidth = 1.959964 * Math.sqrt((p * (1 - p)) / n);
  return { mean: p, halfWidth, lo: Math.max(0, p - halfWidth), hi: Math.min(1, p + halfWidth) };
}

export function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += xs[i] ?? 0;
    sy += ys[i] ?? 0;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den > 1e-12 ? num / den : 0;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

export function chiSquareUniform(counts: readonly number[]): number {
  const total = counts.reduce((sum, c) => sum + c, 0);
  const expected = total / counts.length;
  let chi = 0;
  for (const c of counts) {
    const diff = c - expected;
    chi += (diff * diff) / expected;
  }
  return chi;
}

export function isPermutation(values: readonly number[], count: number): boolean {
  if (values.length !== count) return false;
  const seen = new Set(values);
  if (seen.size !== count) return false;
  for (let i = 0; i < count; i += 1) {
    if (!seen.has(i)) return false;
  }
  return true;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx] ?? 0;
}
