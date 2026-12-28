import type { Db } from '@/db/client';
import { outbox } from '@/db/schema';
import type { EnqueueInput } from './types';

export async function enqueue(tx: Db, input: EnqueueInput): Promise<void> {
  if (input.dedupeKey.trim().length === 0) {
    throw new RangeError('outbox dedupeKey must not be empty');
  }
  await tx
    .insert(outbox)
    .values({
      kind: input.kind,
      payload: input.payload,
      dedupeKey: input.dedupeKey,
      ...(input.notBefore ? { nextAttemptAt: input.notBefore } : {}),
    })
    .onConflictDoNothing({ target: outbox.dedupeKey });
}
