import { sql, type SQL } from 'drizzle-orm';

/**
 * `previous_gateway_refs` with the refund's current reference added, and with one
 * found by key that was never stored. A late webhook for either must be recognised.
 */
export function archivedGatewayRefs(foundRef: string | null): SQL {
  return sql`previous_gateway_refs || ARRAY(
    SELECT DISTINCT old.ref FROM unnest(ARRAY[gateway_ref, ${foundRef}::text]) AS old(ref)
    WHERE old.ref IS NOT NULL AND old.ref <> ALL(previous_gateway_refs)
  )`;
}
