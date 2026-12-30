export const JOBS_REQUEST_TIMEOUT_MS: number;
export const DEMO_RESET_TIMEOUT_MS: number;
export function buildDemoResetKey(now: Date): string;
export function shouldRunDemoReset(
  demoMode: boolean,
  now: Date,
  resetHourUtc: number,
  lastDemoResetKey: string | null,
): boolean;
export function fetchLastDemoResetKey(opts: {
  appUrl: string;
  jobsSecret: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  log?: (line: string) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string | null>;
export function readSchedulerConfig(source?: Record<string, string | undefined>): {
  appUrl: string;
  jobsSecret: string;
  intervalSeconds: number;
  demoResetHourUtc: number;
  demoMode: boolean;
};
export function runSchedulerTick(opts: {
  appUrl: string;
  jobsSecret: string;
  demoMode: boolean;
  demoResetHourUtc: number;
  now?: Date;
  lastDemoResetKey?: string | null;
  jobsTimeoutMs?: number;
  demoResetTimeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  log?: (line: string) => void;
}): Promise<{ lastDemoResetKey: string | null }>;
