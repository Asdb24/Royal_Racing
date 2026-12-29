import { describe, expect, it } from 'vitest';
import { describeDeadJob, describeFailedRefund } from './recovery-describe';

describe('recovery plain-language descriptions', () => {
  it('describes every dead job kind without leaking raw error strings into summary keys', () => {
    const kinds = [
      'order_paid_mail',
      'late_refund_mail',
      'ticket_cancelled_mail',
      'send_refund',
      'expire_payment',
    ] as const;

    for (const kind of kinds) {
      const desc = describeDeadJob({ kind, lastError: 'Error: ECONNREFUSED 127.0.0.1:1025 stack...' });
      expect(desc.summaryKey).toBe(`plainJobs.${kind}.what`);
      expect(desc.actionKey).toBe(`plainJobs.${kind}.action`);
      expect(desc.summaryKey).not.toContain('ECONNREFUSED');
      expect(desc.actionKey).not.toContain('127.0.0.1');
    }
  });

  it('describes every failed refund reason cleanly', () => {
    const reasons = [
      'customer',
      'admin',
      'race_day_cancelled',
      'late_payment',
      'amount_mismatch',
    ] as const;

    for (const reason of reasons) {
      const desc = describeFailedRefund(reason);
      expect(desc.summaryKey).toBe(`plainRefunds.${reason}.what`);
      expect(desc.actionKey).toBe(`plainRefunds.${reason}.action`);
    }
  });
});
