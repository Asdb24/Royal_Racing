import type { Db } from '@/db/client';
import { requireActor } from '@/modules/access';
import { checkDemoAdminAction, type DemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';

/** For actions whose rule does not depend on the target. An account keeps its demo mark for life. */
export async function requireAdminFor(
  db: Db,
  actor: Viewer | null,
  action: DemoAdminAction,
): Promise<Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN' | 'DEMO_READ_ONLY'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (auth.ok && checkDemoAdminAction(auth.value, action) !== 'ALLOW') {
    return { ok: false, error: 'DEMO_READ_ONLY' };
  }
  return auth;
}
