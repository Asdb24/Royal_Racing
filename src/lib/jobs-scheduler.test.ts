import { expect, it, vi } from 'vitest';
import {
  buildDemoResetKey,
  fetchLastDemoResetKey,
  readSchedulerConfig,
  runSchedulerTick,
  shouldRunDemoReset,
} from '../../scripts/jobs-scheduler.mjs';

const SECRET = 'super-secret-jobs-token-0123456789ab';

it('triggers demo-reset only when DEMO_MODE is true, hour matches, and not yet run today', () => {
  const atResetHour = new Date('2027-05-01T03:15:00.000Z');
  const beforeResetHour = new Date('2027-05-01T02:59:00.000Z');
  const key = buildDemoResetKey(atResetHour);

  expect(shouldRunDemoReset(false, atResetHour, 3, null)).toBe(false);
  expect(shouldRunDemoReset(true, beforeResetHour, 3, null)).toBe(false);
  expect(shouldRunDemoReset(true, atResetHour, 3, null)).toBe(true);
  expect(shouldRunDemoReset(true, atResetHour, 3, key)).toBe(false);
});

it('calls /api/internal/jobs and optionally demo-reset once per day without logging JOBS_SECRET', async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const logs: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });

  const base = { appUrl: 'http://app:3000', jobsSecret: SECRET, demoResetHourUtc: 3, fetchImpl: fetchMock, log: (l: string) => logs.push(l) };
  const sOff = await runSchedulerTick({ ...base, demoMode: false, now: new Date('2027-05-01T03:10:00.000Z'), lastDemoResetKey: null });
  expect(calls.map((c) => c.url)).toEqual(['http://app:3000/api/internal/jobs']);
  expect(calls[0]!.auth).toBe(`Bearer ${SECRET}`);
  expect(sOff.lastDemoResetKey).toBeNull();

  calls.length = 0;
  const sOn = await runSchedulerTick({ ...base, demoMode: true, now: new Date('2027-05-01T03:10:00.000Z'), lastDemoResetKey: null });
  expect(calls.map((c) => c.url)).toEqual(['http://app:3000/api/internal/jobs', 'http://app:3000/api/internal/jobs/demo-reset']);
  expect(sOn.lastDemoResetKey).toBe('2027-05-01');

  calls.length = 0;
  await runSchedulerTick({ ...base, demoMode: true, now: new Date('2027-05-01T03:11:00.000Z'), lastDemoResetKey: sOn.lastDemoResetKey });
  expect(calls.map((c) => c.url)).toEqual(['http://app:3000/api/internal/jobs']);

  for (const line of logs) {
    expect(line).not.toContain(SECRET);
    expect(() => JSON.parse(line)).not.toThrow();
  }
});

it('uses a 5-minute timeout for demo-reset while keeping 30 seconds for regular jobs', async () => {
  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
  try {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await runSchedulerTick({
      appUrl: 'http://app:3000',
      jobsSecret: SECRET,
      demoMode: true,
      demoResetHourUtc: 3,
      now: new Date('2027-05-01T03:05:00.000Z'),
      lastDemoResetKey: null,
      fetchImpl: fetchMock,
      log: () => {},
    });
    expect(timeoutSpy).toHaveBeenNthCalledWith(1, 30_000);
    expect(timeoutSpy).toHaveBeenNthCalledWith(2, 300_000);
  } finally {
    timeoutSpy.mockRestore();
  }
});

it('reports a reset that is already running as info and asks again on the next tick', async () => {
  const cases = [
    { resetResponse: new Response(JSON.stringify({ error: 'ALREADY_RUNNING' }), { status: 409 }), level: 'info' },
    { resetResponse: new Response('', { status: 409 }), level: 'warn' },
    { resetResponse: new Response(JSON.stringify({ error: 'ALREADY_RUNNING' }), { status: 503 }), level: 'warn' },
  ];

  for (const { resetResponse, level } of cases) {
    const logs: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/demo-reset')
        ? resetResponse.clone()
        : new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const next = await runSchedulerTick({
      appUrl: 'http://app:3000',
      jobsSecret: SECRET,
      demoMode: true,
      demoResetHourUtc: 3,
      now: new Date('2027-05-01T03:10:00.000Z'),
      lastDemoResetKey: null,
      fetchImpl: fetchMock,
      log: (line: string) => logs.push(JSON.parse(line) as Record<string, unknown>),
    });
    expect(next.lastDemoResetKey).toBeNull();
    const resetLog = logs.find((entry) => entry.event === 'scheduler.demo_reset');
    expect(resetLog?.level).toBe(level);
    expect(resetLog?.alreadyRunning).toBe(level === 'info' ? true : undefined);
  }
});

it('keeps retrying demo-reset on unexpected server errors', async () => {
  const logs: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (url: string) =>
    url.endsWith('/demo-reset')
      ? new Response(JSON.stringify({ error: 'BOOM' }), { status: 500 })
      : new Response(JSON.stringify({ ok: true }), { status: 200 }),
  );
  const next = await runSchedulerTick({
    appUrl: 'http://app:3000',
    jobsSecret: SECRET,
    demoMode: true,
    demoResetHourUtc: 3,
    now: new Date('2027-05-01T03:10:00.000Z'),
    lastDemoResetKey: null,
    fetchImpl: fetchMock,
    log: (line: string) => logs.push(JSON.parse(line) as Record<string, unknown>),
  });
  expect(next.lastDemoResetKey).toBeNull();
  const resetLog = logs.find((entry) => entry.event === 'scheduler.demo_reset');
  expect(resetLog?.level).toBe('warn');
});

it('retries demo-reset when server responds 409 LEASE_LOST instead of ALREADY_RUNNING', async () => {
  const logs: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (url: string) =>
    url.endsWith('/demo-reset')
      ? new Response(JSON.stringify({ error: 'LEASE_LOST' }), { status: 409 })
      : new Response(JSON.stringify({ ok: true }), { status: 200 }),
  );
  const next = await runSchedulerTick({
    appUrl: 'http://app:3000',
    jobsSecret: SECRET,
    demoMode: true,
    demoResetHourUtc: 3,
    now: new Date('2027-05-01T03:10:00.000Z'),
    lastDemoResetKey: null,
    fetchImpl: fetchMock,
    log: (line: string) => logs.push(JSON.parse(line) as Record<string, unknown>),
  });
  expect(next.lastDemoResetKey).toBeNull();
  const resetLog = logs.find((entry) => entry.event === 'scheduler.demo_reset');
  expect(resetLog?.level).toBe('warn');
  expect(resetLog?.alreadyRunning).toBeUndefined();
});

it('runs missed demo reset later the same UTC day and supports status hydration (OP-4)', async () => {
  expect(shouldRunDemoReset(true, new Date('2027-05-01T04:00:00.000Z'), 3, null)).toBe(true);
  expect(shouldRunDemoReset(true, new Date('2027-05-01T02:59:00.000Z'), 3, null)).toBe(false);
  expect(shouldRunDemoReset(true, new Date('2027-05-01T04:00:00.000Z'), 3, '2027-05-01')).toBe(false);

  const fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ lastResetAt: '2027-05-01T03:02:00.000Z' }), { status: 200 }),
  );
  const key = await fetchLastDemoResetKey({
    appUrl: 'http://app:3000',
    jobsSecret: SECRET,
    fetchImpl: fetchMock,
    log: () => {},
  });
  expect(key).toBe('2027-05-01');
  expect(fetchMock).toHaveBeenCalledWith(
    'http://app:3000/api/internal/jobs/demo-reset',
    expect.objectContaining({ method: 'GET' }),
  );
});

it('aborts in-flight fetch when shutdown signal fires and rejects invalid scheduler env (OP-4, OP-9)', async () => {
  const controller = new AbortController();
  let capturedSignal: AbortSignal | undefined;
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    capturedSignal = init?.signal ?? undefined;
    controller.abort();
    throw new DOMException('Aborted', 'AbortError');
  });
  await runSchedulerTick({
    appUrl: 'http://app:3000',
    jobsSecret: SECRET,
    demoMode: false,
    demoResetHourUtc: 3,
    lastDemoResetKey: null,
    signal: controller.signal,
    fetchImpl: fetchMock,
    log: () => {},
  });
  expect(capturedSignal?.aborted).toBe(true);

  expect(() => readSchedulerConfig({ JOBS_SECRET: SECRET, JOBS_INTERVAL_SECONDS: 'abc' })).toThrow(/JOBS_INTERVAL_SECONDS/);
  expect(() => readSchedulerConfig({ JOBS_SECRET: SECRET, JOBS_INTERVAL_SECONDS: '5' })).toThrow(/JOBS_INTERVAL_SECONDS/);
  expect(() => readSchedulerConfig({ JOBS_SECRET: SECRET, DEMO_RESET_HOUR_UTC: '25' })).toThrow(/DEMO_RESET_HOUR_UTC/);
  expect(() => readSchedulerConfig({ JOBS_SECRET: SECRET, DEMO_RESET_HOUR_UTC: '-1' })).toThrow(/DEMO_RESET_HOUR_UTC/);
  expect(() => readSchedulerConfig({ JOBS_SECRET: SECRET, DEMO_MODE: 'maybe' })).toThrow(/DEMO_MODE/);
});
