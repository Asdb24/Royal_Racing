import { pathToFileURL } from 'node:url';

export const JOBS_REQUEST_TIMEOUT_MS = 30_000;
export const DEMO_RESET_TIMEOUT_MS = 300_000;

export function buildDemoResetKey(now) {
  return now.toISOString().slice(0, 10);
}

export function shouldRunDemoReset(demoMode, now, resetHourUtc, lastDemoResetKey) {
  if (!demoMode) return false;
  if (now.getUTCHours() < resetHourUtc) return false;
  return lastDemoResetKey !== buildDemoResetKey(now);
}

function defaultLog(line) {
  process.stdout.write(`${line}\n`);
}

function emit(log, level, event, fields = {}) {
  log(JSON.stringify({ time: new Date().toISOString(), level, requestId: 'jobs-scheduler', event, ...fields }));
}

function buildRequestSignal(timeoutMs, shutdownSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return shutdownSignal ? AbortSignal.any([timeoutSignal, shutdownSignal]) : timeoutSignal;
}

async function isAlreadyRunningResponse(res) {
  if (res.status !== 409) return false;
  try {
    const body = await res.clone().json();
    return body?.error === 'ALREADY_RUNNING';
  } catch {
    return false;
  }
}

async function postJob({ url, jobsSecret, jobName, fetchImpl, log, timeoutMs, acceptAlreadyRunning, extraHeaders, signal }) {
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${jobsSecret}`, ...(extraHeaders ?? {}) },
      signal: buildRequestSignal(timeoutMs, signal),
    });
    if (!res.ok && acceptAlreadyRunning && (await isAlreadyRunningResponse(res))) {
      emit(log, 'info', `scheduler.${jobName}`, {
        status: res.status,
        alreadyRunning: true,
        durationMs: Date.now() - started,
      });
      // The other run may still fail. Ask again on the next tick: the server skips a day that is done.
      return false;
    }
    const ok = res.ok;
    emit(log, ok ? 'info' : 'warn', `scheduler.${jobName}`, {
      status: res.status,
      durationMs: Date.now() - started,
    });
    return ok;
  } catch (err) {
    emit(log, 'error', `scheduler.${jobName}_error`, {
      errorName: err instanceof Error ? err.name : 'UnknownError',
      durationMs: Date.now() - started,
    });
    return false;
  }
}

export async function fetchLastDemoResetKey(opts) {
  const origin = opts.appUrl.replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? defaultLog;
  try {
    const res = await fetchImpl(`${origin}/api/internal/jobs/demo-reset`, {
      method: 'GET',
      headers: { authorization: `Bearer ${opts.jobsSecret}` },
      signal: buildRequestSignal(opts.timeoutMs ?? JOBS_REQUEST_TIMEOUT_MS, opts.signal),
    });
    if (!res.ok) return null;
    const body = await res.json();
    if (typeof body?.lastResetAt !== 'string') return null;
    const parsed = new Date(body.lastResetAt);
    return Number.isNaN(parsed.getTime()) ? null : buildDemoResetKey(parsed);
  } catch (err) {
    emit(log, 'warn', 'scheduler.demo_reset_status_error', {
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    return null;
  }
}

export async function runSchedulerTick(opts) {
  const origin = opts.appUrl.replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? defaultLog;
  const now = opts.now ?? new Date();
  let lastDemoResetKey = opts.lastDemoResetKey ?? null;

  await postJob({
    url: `${origin}/api/internal/jobs`,
    jobsSecret: opts.jobsSecret,
    jobName: 'jobs',
    fetchImpl,
    log,
    timeoutMs: opts.jobsTimeoutMs ?? JOBS_REQUEST_TIMEOUT_MS,
    acceptAlreadyRunning: false,
    signal: opts.signal,
  });

  if (opts.signal?.aborted) return { lastDemoResetKey };

  if (shouldRunDemoReset(opts.demoMode, now, opts.demoResetHourUtc, lastDemoResetKey)) {
    const ok = await postJob({
      url: `${origin}/api/internal/jobs/demo-reset`,
      jobsSecret: opts.jobsSecret,
      jobName: 'demo_reset',
      fetchImpl,
      log,
      timeoutMs: opts.demoResetTimeoutMs ?? DEMO_RESET_TIMEOUT_MS,
      acceptAlreadyRunning: true,
      extraHeaders: { 'x-rr-scheduler': '1' },
      signal: opts.signal,
    });
    if (ok) {
      lastDemoResetKey = buildDemoResetKey(now);
    }
  }
  return { lastDemoResetKey };
}

function parseIntSetting(name, raw, min, max, fallback) {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${name}: expected integer between ${min} and ${max}`);
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}: expected integer between ${min} and ${max}`);
  }
  return value;
}

export function readSchedulerConfig(source = process.env) {
  const appUrl = (source.APP_URL || 'http://app:3000').trim();
  const jobsSecret = (source.JOBS_SECRET || '').trim();
  if (!jobsSecret) {
    throw new Error('JOBS_SECRET is required for jobs-scheduler');
  }
  const intervalSeconds = parseIntSetting('JOBS_INTERVAL_SECONDS', source.JOBS_INTERVAL_SECONDS, 10, 86_400, 60);
  const demoResetHourUtc = parseIntSetting('DEMO_RESET_HOUR_UTC', source.DEMO_RESET_HOUR_UTC, 0, 23, 3);
  const demoModeRaw = (source.DEMO_MODE || '').trim().toLowerCase();
  if (demoModeRaw !== '' && demoModeRaw !== 'true' && demoModeRaw !== '1' && demoModeRaw !== 'false' && demoModeRaw !== '0') {
    throw new Error('Invalid DEMO_MODE: expected true, false, 1, or 0');
  }
  const demoMode = demoModeRaw === 'true' || demoModeRaw === '1';
  return { appUrl, jobsSecret, intervalSeconds, demoResetHourUtc, demoMode };
}

async function startScheduler() {
  const cfg = readSchedulerConfig();
  const controller = new AbortController();
  let stopping = false;
  let sleepResolve = null;
  let sleepTimer = null;

  const stop = () => {
    stopping = true;
    controller.abort();
    emit(defaultLog, 'info', 'scheduler.stopping');
    if (sleepTimer) {
      clearTimeout(sleepTimer);
      sleepTimer = null;
    }
    if (sleepResolve) sleepResolve();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  emit(defaultLog, 'info', 'scheduler.started', {
    intervalSeconds: cfg.intervalSeconds,
    demoMode: cfg.demoMode,
    demoResetHourUtc: cfg.demoResetHourUtc,
  });

  let lastDemoResetKey = cfg.demoMode
    ? await fetchLastDemoResetKey({
        appUrl: cfg.appUrl,
        jobsSecret: cfg.jobsSecret,
        signal: controller.signal,
      })
    : null;

  while (!stopping) {
    const next = await runSchedulerTick({
      appUrl: cfg.appUrl,
      jobsSecret: cfg.jobsSecret,
      demoMode: cfg.demoMode,
      demoResetHourUtc: cfg.demoResetHourUtc,
      lastDemoResetKey,
      signal: controller.signal,
    });
    lastDemoResetKey = next.lastDemoResetKey;
    if (stopping) break;
    await new Promise((resolve) => {
      sleepResolve = resolve;
      sleepTimer = setTimeout(resolve, cfg.intervalSeconds * 1000);
    });
    sleepTimer = null;
    sleepResolve = null;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  startScheduler().catch((err) => {
    emit(
      (line) => process.stderr.write(`${line}\n`),
      'error',
      'scheduler.fatal',
      { errorName: err instanceof Error ? err.name : 'UnknownError' },
    );
    process.exit(1);
  });
}
