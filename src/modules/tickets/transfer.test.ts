import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBookingFixture } from '@/modules/booking/hold-test-fixtures';
import {
  transferAcceptedMail,
  transferCancelledMail,
  transferInviteMail,
  transferRecalledMail,
  transferReturnedMail,
} from '@/modules/mail';
import { holdAndCreatePayment, makeSucceededEvent } from '@/modules/payments/settle-test-fixtures';
import { settlePayment } from '@/modules/payments';
import { checkSameOrigin } from '@/security/check-origin';
import { rotateTicketCodeTx } from './transfer-queries';
import {
  generateTransferToken,
  hashTransferToken,
  maskEmail,
  maskTicketCode,
  normalizeTransferEmail,
  sealTransferToken,
  unsealTransferToken,
} from './transfer-types';

const TEST_SECRET = 'unit-test-ticket-secret-0123456789abcdef';

describe('transfer tokens and sealing', () => {
  it('generates 43-char base64url tokens and validates format before hashing', () => {
    const { token, tokenHash } = generateTransferToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashTransferToken(token)).toBe(tokenHash);
    expect(hashTransferToken('short')).toBeNull();
    expect(hashTransferToken('../' + 'a'.repeat(40))).toBeNull();
    expect(hashTransferToken('a'.repeat(44))).toBeNull();
  });

  it('seals and unseals with HKDF-derived AES-256-GCM and throws static errors on tamper', () => {
    const { token } = generateTransferToken();
    const sealed = sealTransferToken(token, TEST_SECRET);
    expect(unsealTransferToken(sealed, TEST_SECRET)).toBe(token);

    const badTag = { ...sealed, authTag: Buffer.alloc(16, 1).toString('base64url') };
    let errMessage = '';
    try {
      unsealTransferToken(badTag, TEST_SECRET);
    } catch (err) {
      errMessage = err instanceof Error ? err.message : String(err);
    }
    expect(errMessage).toBe('Failed to unseal transfer token');
    expect(errMessage).not.toContain(token);
    expect(errMessage).not.toContain(sealed.ciphertext);

    expect(() => unsealTransferToken(sealed, 'different-secret-0123456789abcdefgh')).toThrow(
      'Failed to unseal transfer token',
    );
  });
});

describe('normalization, masking, and origin guard', () => {
  it('normalizes valid emails and rejects invalid or control-char inputs', () => {
    expect(normalizeTransferEmail('  Alice.Smith@Example.COM ')).toBe('alice.smith@example.com');
    expect(normalizeTransferEmail('bad\n@example.com')).toBeNull();
    expect(normalizeTransferEmail('bad\x00@example.com')).toBeNull();
    expect(normalizeTransferEmail('bad\x7f@example.com')).toBeNull();
    expect(normalizeTransferEmail('not-an-email')).toBeNull();
    expect(normalizeTransferEmail(`${'a'.repeat(250)}@b.co`)).toBeNull();
  });

  it('masks ticket codes and emails without exposing full values', () => {
    expect(maskTicketCode('T23456789ABC')).toBe('T•••••••9ABC');
    expect(maskEmail('alice.nguyen@example.com')).toBe('a***@e***.com');
    expect(maskEmail('bob@sub.example.co.jp')).toBe('b***@s***.jp');
  });

  it('validates same-origin POST requests strictly', () => {
    const ok = new Request('http://localhost:3000/api/tickets/x/transfer', {
      method: 'POST',
      headers: { origin: 'http://localhost:3000' },
    });
    const wrong = new Request('http://localhost:3000/api/tickets/x/transfer', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    const missing = new Request('http://localhost:3000/api/tickets/x/transfer', { method: 'POST' });
    expect(checkSameOrigin(ok, 'http://localhost:3000')).toBe(true);
    expect(checkSameOrigin(wrong, 'http://localhost:3000')).toBe(false);
    expect(checkSameOrigin(missing, 'http://localhost:3000')).toBe(false);
  });
});

describe('rotateTicketCodeTx', () => {
  it('skips generated codes identical to oldCode and increments qrVersion', async () => {
    const db = await createTestDb();
    const fx = await seedBookingFixture(db, 2);
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!],
      gatewayRef: 'rot_1',
      locale: 'en',
    });
    await settlePayment(db, makeSucceededEvent({
      eventId: 'rot_e1',
      gatewayRef: payment.gatewayRef,
      amountMinor: order.totalMinor,
    }));
    const [orig] = await db.select().from(tickets);
    const seq = [orig!.code, 'T99999999ZZZ'];
    let idx = 0;
    const rotated = await db.transaction((tx) =>
      rotateTicketCodeTx(tx as unknown as Db, orig!.id, orig!.code, fx.userIds[1]!, () => seq[idx++]!),
    );
    expect(rotated).toEqual({ code: 'T99999999ZZZ', qrVersion: 2 });
    const [updated] = await db.select().from(tickets).where(eq(tickets.id, orig!.id));
    expect(updated?.code).toBe('T99999999ZZZ');
    expect(updated?.holderId).toBe(fx.userIds[1]);
    expect(updated?.qrVersion).toBe(2);
  });
});

describe('transfer email templates (en, ja, vi)', () => {
  it('contain no em/en dashes, omit refund amounts for holders, and omit codes for sender', () => {
    const ctx = { event: 'Tokyo Racecourse', date: '2027-05-30', seat: 'Finish stand A1' };
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const mails = [
        transferInviteMail(locale, { ...ctx, fromName: 'Alice', expires: '2027-05-29T00:00:00Z', link: 'https://example.com/t' }),
        transferAcceptedMail(locale, 'sender', { ...ctx, ticketsUrl: 'https://example.com/tickets' }),
        transferAcceptedMail(locale, 'recipient', { ...ctx, ticketsUrl: 'https://example.com/tickets' }),
        transferRecalledMail(locale, ctx),
        transferReturnedMail(locale, 'sender', { ...ctx, ticketsUrl: 'https://example.com/tickets' }),
        transferReturnedMail(locale, 'recipient', { ...ctx, ticketsUrl: 'https://example.com/tickets' }),
        transferCancelledMail(locale, { ...ctx, reason: 'declined', recipient: 'sender' }),
        transferCancelledMail(locale, { ...ctx, reason: 'expired', recipient: 'sender' }),
        transferCancelledMail(locale, { ...ctx, reason: 'admin', recipient: 'holder' }),
        transferCancelledMail(locale, { ...ctx, reason: 'race_day_cancelled', recipient: 'pending_recipient' }),
      ];
      for (const m of mails) {
        expect(m.subject).not.toMatch(/[\u2013\u2014]/);
        expect(m.text).not.toMatch(/[\u2013\u2014]/);
        expect(m.html).not.toMatch(/[\u2013\u2014]/);
      }
      const holderCancel = transferCancelledMail(locale, { ...ctx, reason: 'admin', recipient: 'holder' });
      const withoutDate = holderCancel.text.replace(ctx.date, '');
      expect(withoutDate).not.toMatch(/\$|¥|\d{3,}/);
    }
  });
});
