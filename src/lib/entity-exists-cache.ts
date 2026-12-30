/**
 * Short-lived, bounded memory of which catalogue addresses exist. The proxy
 * runs on every request and link prefetch, so it must not ask PostgreSQL each
 * time. Known and unknown addresses are kept apart: a crawler inventing
 * addresses can only push out other invented ones.
 */
export const EXISTS_TTL_MS = 60_000;
export const MISSING_TTL_MS = 10_000;
export const MAX_ENTRIES = 2_000;

interface EntityExistsCache {
  known: Map<string, number>;
  missing: Map<string, number>;
  generation: number;
}

// The proxy and the route handlers are bundled separately but share a process.
const STORE_KEY = Symbol.for('rr.entity-exists-cache');
type GlobalWithStore = typeof globalThis & { [STORE_KEY]?: EntityExistsCache };

function store(): EntityExistsCache {
  const holder = globalThis as GlobalWithStore;
  holder[STORE_KEY] ??= { known: new Map(), missing: new Map(), generation: 0 };
  return holder[STORE_KEY];
}

function isFresh(entries: Map<string, number>, key: string, now: number): boolean {
  const expiresAt = entries.get(key);
  if (expiresAt === undefined) return false;
  if (expiresAt > now) return true;
  entries.delete(key);
  return false;
}

export function readEntityExists(key: string, now = performance.now()): boolean | undefined {
  const { known, missing } = store();
  if (isFresh(known, key, now)) return true;
  if (isFresh(missing, key, now)) return false;
  return undefined;
}

/** Marks the current state of the catalogue; pass it back to `rememberEntityExists`. */
export function entityExistsGeneration(): number {
  return store().generation;
}

export function rememberEntityExists(
  key: string,
  exists: boolean,
  generation: number,
  now = performance.now(),
): void {
  const cache = store();
  // The catalogue changed while the query ran: its answer may already be old.
  if (generation !== cache.generation) return;
  const target = exists ? cache.known : cache.missing;
  (exists ? cache.missing : cache.known).delete(key);
  target.delete(key);
  if (target.size >= MAX_ENTRIES) {
    const oldest = target.keys().next();
    if (!oldest.done) target.delete(oldest.value);
  }
  target.set(key, now + (exists ? EXISTS_TTL_MS : MISSING_TTL_MS));
}

export function clearEntityExistsCache(): void {
  const cache = store();
  cache.known.clear();
  cache.missing.clear();
  cache.generation += 1;
}
