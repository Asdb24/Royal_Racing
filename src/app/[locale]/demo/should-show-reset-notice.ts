import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { users } from '@/db/schema';
import { isDemoMode } from '@/env';
import { isExactOrderCode } from '@/modules/admin';
import { readDemoLastResetAt } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';

const SIMULATOR_REF_RE = /^sim_\d+_RR[2-9A-HJ-NP-Z]{8}$/i;

export function isValidSimulatorRef(ref: string): boolean {
  return SIMULATOR_REF_RE.test(ref.trim());
}

export async function shouldShowDemoResetNotice(
  viewer: Pick<Viewer, 'id' | 'isDemo'>,
  kind: 'order' | 'simulator',
  rawIdentifier: string,
): Promise<boolean> {
  if (!isDemoMode() || viewer.isDemo !== true) return false;
  const isValid =
    kind === 'order' ? isExactOrderCode(rawIdentifier) : isValidSimulatorRef(rawIdentifier);
  if (!isValid) return false;

  const database = db();
  const [lastResetAt, userRows] = await Promise.all([
    readDemoLastResetAt(database),
    database
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, viewer.id))
      .limit(1),
  ]);
  const createdAt = userRows[0]?.createdAt;
  if (!lastResetAt || !createdAt) return false;
  return lastResetAt.getTime() > createdAt.getTime();
}
