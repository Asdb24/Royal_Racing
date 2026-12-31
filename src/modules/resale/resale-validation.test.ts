import { describe, expect, it } from 'vitest';
import { MAX_PG_INT4 } from '@/db/int4';
import { createTestDb } from '@/db/testing';
import { resaleSoldMail } from '@/modules/mail';
import { createResaleListing, listPublicResaleListings } from './index';
import { seedResaleWorld } from './resale-test-fixtures';

describe('resale validation and mail templates', () => {
  it('rejects invalid prices before touching the database', async () => {
    const db = await createTestDb();
    for (const bad of [0, -1, -100, 1.5, NaN, Infinity, MAX_PG_INT4 + 1]) {
      const res = await createResaleListing(db, {
        actorId: 'u-1',
        ticketCode: 'T23456789ABC',
        askPriceMinor: bad,
      });
      expect(res).toEqual({ ok: false, error: 'INVALID_PRICE' });
    }
  });

  it('clamps extreme limit values and rejects malformed or oversized cursors', async () => {
    const db = await createTestDb();
    await seedResaleWorld(db);
    for (const limit of [1_000_000_000, -1, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const page = await listPublicResaleListings(db, { limit, cursor: 'a'.repeat(10_000) });
      expect(page.items).toEqual([]);
      expect(page.nextCursor).toBeNull();
    }
  });

  it('formats resaleSoldMail in en, ja, vi with no em dashes or en dashes, consistent DEMO footer, and escapes HTML', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const isDemo of [true, false]) {
        const mail = resaleSoldMail(locale, {
          name: '<script>x</script> Alice',
          orderCode: 'RR23456789',
          ticketCode: 'T23456789ABC',
          amountFormatted: '¥8,000',
          adjustmentNumber: 'RR-2027-000002',
          orderUrl: 'https://example.com/orders/RR23456789',
          isDemo,
        });
        expect(mail.subject).toContain('RR23456789');
        expect(mail.subject.includes('[DEMO]')).toBe(isDemo);
        expect(mail.subject).not.toMatch(/[\u2013\u2014]/);
        expect(mail.text).not.toMatch(/[\u2013\u2014]/);
        expect(mail.html).not.toMatch(/[\u2013\u2014]/);
        expect(mail.text).toContain('T23456789ABC');
        expect(mail.text).toContain('RR-2027-000002');
        expect(mail.html).not.toContain('<script>');
        expect(mail.html).toContain('&lt;script&gt;');
        expect(mail.text).toContain('DEMO');
        expect(mail.html).toContain('DEMO');
      }
    }
  });
});
