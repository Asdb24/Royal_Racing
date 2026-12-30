import type { OutboxKind } from '@/modules/outbox';
import type { RefundReason } from './types';

export interface PlainRecoveryDescription {
  summaryKey: string;
  actionKey: string;
}

export function describeDeadJob(job: {
  kind: OutboxKind;
  lastError: string | null;
}): PlainRecoveryDescription {
  return {
    summaryKey: `plainJobs.${job.kind}.what`,
    actionKey: `plainJobs.${job.kind}.action`,
  };
}

export function describeFailedRefund(reason: RefundReason): PlainRecoveryDescription {
  return {
    summaryKey: `plainRefunds.${reason}.what`,
    actionKey: `plainRefunds.${reason}.action`,
  };
}
