import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

const { limitMock } = vi.hoisted(() => ({ limitMock: vi.fn<() => Promise<unknown[]>>() }));

vi.mock('@/db/client', () => ({
  db: () => ({ select: () => ({ from: () => ({ where: () => ({ limit: limitMock }) }) }) }),
}));

const FOUND = [{ ok: 1 }];

let logLine: MockInstance<typeof process.stdout.write>;

async function load() {
  vi.resetModules();
  const [{ entityExistsForPath, MAX_RUNNING_QUERIES }, cache] = await Promise.all([
    import('./entity-exists'),
    import('./entity-exists-cache'),
  ]);
  cache.clearEntityExistsCache();
  return { entityExistsForPath, MAX_RUNNING_QUERIES, cache };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-01T00:00:00Z') });
  vi.stubEnv('DATABASE_URL', 'postgres://unused');
  logLine = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  limitMock.mockReset();
  limitMock.mockResolvedValue(FOUND);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('entityExistsForPath', () => {
  it('leaves other addresses alone and rejects unreadable slugs without a query', async () => {
    const { entityExistsForPath } = await load();
    expect(await entityExistsForPath('/season')).toBe(true);
    expect(await entityExistsForPath('/venues')).toBe(true);
    expect(await entityExistsForPath('/venues/tokyo/history')).toBe(true);
    expect(await entityExistsForPath('/venues/%00')).toBe(false);
    expect(limitMock).not.toHaveBeenCalled();
  });

  it('asks the database once for simultaneous and repeated requests, until the answer expires', async () => {
    const { entityExistsForPath, cache } = await load();
    const answers = await Promise.all(
      Array.from({ length: 30 }, () => entityExistsForPath('/venues/tokyo')),
    );
    expect(answers.every(Boolean)).toBe(true);
    await entityExistsForPath('/venues/TOKYO');
    expect(limitMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(cache.EXISTS_TTL_MS + 1);
    await entityExistsForPath('/venues/tokyo');
    expect(limitMock).toHaveBeenCalledTimes(2);
  });

  it('forgets a missing address sooner, so a newly published one appears', async () => {
    const { entityExistsForPath, cache } = await load();
    limitMock.mockResolvedValue([]);
    expect(await entityExistsForPath('/horses/newcomer')).toBe(false);
    expect(await entityExistsForPath('/horses/newcomer')).toBe(false);
    expect(limitMock).toHaveBeenCalledTimes(1);

    limitMock.mockResolvedValue(FOUND);
    vi.advanceTimersByTime(cache.MISSING_TTL_MS + 1);
    expect(await entityExistsForPath('/horses/newcomer')).toBe(true);
  });

  it('gives up on a silent database, lets the page answer, and stops asking for a while', async () => {
    const { entityExistsForPath } = await load();
    limitMock.mockReturnValue(new Promise(() => {}));
    const first = entityExistsForPath('/venues/tokyo');
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await first).toBe(true);
    expect(await entityExistsForPath('/venues/nakayama')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(1);

    limitMock.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await entityExistsForPath('/venues/nakayama')).toBe(false);
  });

  it('fails open on a database error and does not remember that answer', async () => {
    const { entityExistsForPath } = await load();
    limitMock.mockRejectedValueOnce(new Error('connection refused'));
    expect(await entityExistsForPath('/jockeys/nobody')).toBe(true);
    limitMock.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await entityExistsForPath('/jockeys/nobody')).toBe(false);
  });
});

describe('entityExistsForPath monotonic clock (C-6)', () => {
  it('keeps cache TTLs and failure pause immune to forward and backward wall-clock jumps', async () => {
    const { entityExistsForPath, cache } = await load();
    expect(await entityExistsForPath('/venues/tokyo')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 3_600_000);
    expect(await entityExistsForPath('/venues/tokyo')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(1);

    limitMock.mockRejectedValueOnce(new Error('db down'));
    expect(await entityExistsForPath('/venues/kyoto')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + 3_600_000);
    expect(await entityExistsForPath('/venues/hanshin')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() - 7_200_000);
    await vi.advanceTimersByTimeAsync(5_001);
    limitMock.mockResolvedValue([]);
    expect(await entityExistsForPath('/venues/hanshin')).toBe(false);
    expect(limitMock).toHaveBeenCalledTimes(3);

    vi.setSystemTime(Date.now() + 3_600_000);
    expect(cache.readEntityExists('venues/hanshin')).toBe(false);
  });
});

describe('entityExistsForPath when the database fails', () => {
  it('lets the page through and logs one line without the password', async () => {
    const { entityExistsForPath } = await load();
    limitMock.mockRejectedValueOnce(new Error('cannot reach postgres://royal:hunter2-secret@db:5432/royal'));
    expect(await entityExistsForPath('/venues/kyoto')).toBe(true);
    expect(logLine).toHaveBeenCalledOnce();
    const line = String(logLine.mock.calls[0]![0]);
    expect(JSON.parse(line)).toMatchObject({ level: 'warn', event: 'entity_exists.fail_open', page: 'venues/kyoto' });
    expect(line).not.toContain('hunter2-secret');
  });
});

describe('entityExistsForPath under load', () => {
  it('runs a few queries at a time, counting the ones nobody waits for any more', async () => {
    const { entityExistsForPath, MAX_RUNNING_QUERIES } = await load();
    const settle: ((rows: unknown[]) => void)[] = [];
    limitMock.mockImplementation(() => new Promise((resolve) => { settle.push(resolve); }));
    const scan = Array.from({ length: 25 }, (_, i) => entityExistsForPath(`/venues/scan-${i}`));
    await vi.advanceTimersByTimeAsync(1_500);
    expect((await Promise.all(scan)).every(Boolean)).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(MAX_RUNNING_QUERIES);

    await vi.advanceTimersByTimeAsync(5_001);
    expect(await entityExistsForPath('/venues/scan-30')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(MAX_RUNNING_QUERIES);

    for (const answer of settle) answer([]);
    await vi.advanceTimersByTimeAsync(0);
    limitMock.mockResolvedValue([]);
    expect(await entityExistsForPath('/venues/scan-31')).toBe(false);
  });

  it('asks again when the catalogue changed while a query was running', async () => {
    const { entityExistsForPath, cache } = await load();
    let answerOld: (rows: unknown[]) => void = () => {};
    limitMock.mockReturnValueOnce(new Promise((resolve) => { answerOld = resolve; }));
    const before = entityExistsForPath('/horses/newcomer');
    await vi.advanceTimersByTimeAsync(0);

    cache.clearEntityExistsCache();
    expect(await entityExistsForPath('/horses/newcomer')).toBe(true);
    answerOld([]);
    expect(await before).toBe(false);
    expect(await entityExistsForPath('/horses/newcomer')).toBe(true);
    expect(limitMock).toHaveBeenCalledTimes(2);
  });
});

describe('entity-exists cache', () => {
  it('drops answers from queries that started before the catalogue changed', async () => {
    const { cache } = await load();
    const generation = cache.entityExistsGeneration();
    cache.clearEntityExistsCache();
    cache.rememberEntityExists('venues/tokyo', false, generation);
    expect(cache.readEntityExists('venues/tokyo')).toBeUndefined();
  });

  it('stays bounded, and invented addresses never push out real ones', async () => {
    const { cache } = await load();
    const generation = cache.entityExistsGeneration();
    cache.rememberEntityExists('venues/tokyo', true, generation);
    for (let i = 0; i <= cache.MAX_ENTRIES; i += 1) {
      cache.rememberEntityExists(`venues/scan-${i}`, false, generation);
    }
    expect(cache.readEntityExists('venues/tokyo')).toBe(true);
    expect(cache.readEntityExists('venues/scan-0')).toBeUndefined();
    expect(cache.readEntityExists(`venues/scan-${cache.MAX_ENTRIES}`)).toBe(false);
  });
});
