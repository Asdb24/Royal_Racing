import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { settings } from '@/db/schema';
import { DEFAULT_REFUND_POLICY, type RefundPolicy } from '@/modules/tickets';

function parsePolicySetting(raw: unknown): RefundPolicy {
  const c = typeof raw === 'object' && raw !== null ? (raw as Partial<RefundPolicy>) : null;
  if (
    c &&
    typeof c.fullBeforeHours === 'number' &&
    typeof c.partialBeforeHours === 'number' &&
    typeof c.partialBps === 'number' &&
    c.fullBeforeHours >= c.partialBeforeHours &&
    c.partialBeforeHours >= 0 &&
    Number.isInteger(c.partialBps) &&
    c.partialBps >= 0 &&
    c.partialBps <= 10_000
  ) {
    return { fullBeforeHours: c.fullBeforeHours, partialBeforeHours: c.partialBeforeHours, partialBps: c.partialBps };
  }
  return DEFAULT_REFUND_POLICY;
}

/** The policy that the administrator set for new race days. */
export async function loadDefaultRefundPolicy(tx: Db): Promise<RefundPolicy> {
  const [row] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'refund_policy'));
  return parsePolicySetting(row?.value);
}
