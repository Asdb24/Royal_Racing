import type { PGlite } from '@electric-sql/pglite';

/** Fails a query that starts while another runs on the same connection, as node-postgres will do. */
export function guardSingleFlight(pglite: PGlite) {
  let inFlight = 0;
  let overlaps = 0;
  const wrap = <T extends (...args: never[]) => Promise<unknown>>(fn: T): T =>
    (async (...args: Parameters<T>) => {
      if (inFlight > 0) {
        overlaps += 1;
        throw new Error('Calling client.query() when the client is already executing a query');
      }
      inFlight += 1;
      try {
        return await fn(...args);
      } finally {
        inFlight -= 1;
      }
    }) as T;

  const origQuery = pglite.query.bind(pglite);
  const origExec = pglite.exec.bind(pglite);
  const origTx = pglite.transaction.bind(pglite);
  pglite.query = wrap(origQuery) as PGlite['query'];
  pglite.exec = wrap(origExec) as PGlite['exec'];
  pglite.transaction = (async (cb: Parameters<PGlite['transaction']>[0]) =>
    origTx((tx) => {
      tx.query = wrap(tx.query.bind(tx)) as typeof tx.query;
      tx.exec = wrap(tx.exec.bind(tx)) as typeof tx.exec;
      return cb(tx);
    })) as PGlite['transaction'];
  return {
    get overlaps() { return overlaps; },
    restore: () => {
      pglite.query = origQuery;
      pglite.exec = origExec;
      pglite.transaction = origTx;
    },
  };
}
