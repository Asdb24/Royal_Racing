import { describe, expect, it } from 'vitest';
import { collectSecretsToRedact, sanitizeErrorMessage } from './index';

describe('sanitizeErrorMessage', () => {
  it('redacts email addresses in SMTP errors', () => {
    const raw = 'SMTP 550 mailbox unavailable for <alice.smith+tag@example.co.jp> (sender: noreply@royal-racing.example)';
    const cleaned = sanitizeErrorMessage(new Error(raw));
    expect(cleaned).not.toContain('alice.smith+tag@example.co.jp');
    expect(cleaned).not.toContain('noreply@royal-racing.example');
    expect(cleaned).toContain('[REDACTED]');
  });

  it('redacts URL credentials including empty-username URLs', () => {
    const raw = 'connect failed smtp://:mailpass123@smtp.internal:587 and postgres://user:dbpass456@db.local/app';
    const cleaned = sanitizeErrorMessage(new Error(raw));
    expect(cleaned).not.toContain('mailpass123');
    expect(cleaned).not.toContain('dbpass456');
    expect(cleaned).toContain('smtp://[REDACTED]@smtp.internal:587');
    expect(cleaned).toContain('postgres://[REDACTED]@db.local/app');
  });

  it('strips NUL and control characters and caps length at <= 500 characters', () => {
    const withControls = `hello\u0000world\r\nline2\u0007\u001b[31mred\u007f`;
    const cleanedControl = sanitizeErrorMessage(new Error(withControls));
    expect(/[\u0000-\u001F\u007F]/.test(cleanedControl)).toBe(false);
    expect(cleanedControl).toContain('hello');
    expect(cleanedControl).toContain('world');

    const longMessage = 'x'.repeat(1200);
    const cleanedLong = sanitizeErrorMessage(new Error(longMessage));
    expect(cleanedLong.length).toBeLessThanOrEqual(500);
    expect(cleanedLong.endsWith('...')).toBe(true);
  });

  it('collectSecretsToRedact includes AUTH_SECRET, REVALIDATE_SECRET, and extracted URL passwords', () => {
    const secrets = collectSecretsToRedact({
      DATABASE_URL: 'postgres://app:db%21secret@localhost:5432/royal',
      SMTP_URL: 'smtp://:smtp%23pass@localhost:1025',
      AUTH_SECRET: 'auth-secret-value-0123456789abcdef',
      REVALIDATE_SECRET: 'revalidate-secret-value-0123456789',
      TICKET_SECRET: 'ticket-secret-value-0123456789abcd',
      PAYMENT_SIMULATOR_SECRET: 'sim-secret-value-0123456789abcdef',
      JOBS_SECRET: 'jobs-secret-value-0123456789abcdef',
      STRIPE_SECRET_KEY: 'sk_test_12345',
      STRIPE_WEBHOOK_SECRET: 'whsec_12345',
    });
    expect(secrets).toContain('auth-secret-value-0123456789abcdef');
    expect(secrets).toContain('revalidate-secret-value-0123456789');
    expect(secrets).toContain('db%21secret');
    expect(secrets).toContain('db!secret');
    expect(secrets).toContain('smtp%23pass');
    expect(secrets).toContain('smtp#pass');

    const leaked = sanitizeErrorMessage(new Error('boom db!secret smtp#pass auth-secret-value-0123456789abcdef revalidate-secret-value-0123456789'), secrets);
    expect(leaked).not.toContain('db!secret');
    expect(leaked).not.toContain('smtp#pass');
    expect(leaked).not.toContain('auth-secret-value-0123456789abcdef');
    expect(leaked).not.toContain('revalidate-secret-value-0123456789');
  });
});

describe('Phase 7 secret and token redaction', () => {
  it('redacts BALLOT_SEED_KEY, transfer invite tokens, and RRA1 alert unsubscribe tokens', () => {
    const secrets = collectSecretsToRedact({
      BALLOT_SEED_KEY: 'ballot-seed-secret-0123456789abcdef',
    });
    expect(secrets).toContain('ballot-seed-secret-0123456789abcdef');

    const raw =
      'failed with ballot-seed-secret-0123456789abcdef url=https://royal.example/tickets/transfer/tok_AbC-123_XYZ token=RRA1.abc_def.sig-123';
    const cleaned = sanitizeErrorMessage(new Error(raw), secrets);
    expect(cleaned).not.toContain('ballot-seed-secret-0123456789abcdef');
    expect(cleaned).not.toContain('tok_AbC-123_XYZ');
    expect(cleaned).not.toContain('RRA1.abc_def.sig-123');
    expect(cleaned).toContain('/tickets/transfer/[REDACTED]');
  });
});
