import { describe, expect, it } from 'vitest';
import { renderInvoicePdf } from './pdf/render';
import { formatShortVerifyUrl, sanitizePdfText } from './pdf/text-wrap';
import type { Invoice } from './snapshot';

const SECRET = 'test-invoice-verify-secret-at-least-32-chars!!';

function makeInvoice(overrides?: { buyerName?: string; companyName?: string; address?: string; taxId?: string }): Invoice {
  return {
    number: 'RR-2026-000001',
    kind: 'invoice',
    originalNumber: null,
    issuedAt: new Date('2026-05-01T00:00:00Z'),
    snapshot: {
      orderCode: 'ORD-2026-ABC123',
      seller: {
        name: { en: 'Royal Racing', ja: 'Royal Racing', vi: 'Royal Racing' },
        address: { en: '1 Track Rd', ja: '1 Track Rd', vi: '1 Track Rd' },
        supportEmail: 'support@royal-racing.example',
      },
      buyer: {
        name: overrides?.buyerName ?? 'Alice',
        email: 'alice@example.com',
        billing: {
          companyName: overrides?.companyName ?? 'ACME Ltd',
          address: overrides?.address ?? '123 Main St',
          taxId: overrides?.taxId ?? 'TAX-123',
        },
      },
      lines: [
        {
          kind: 'ticket',
          raceName: { en: 'Tokyo Yushun', ja: '東京優駿', vi: 'Tokyo Yushun' },
          venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
          standName: { en: 'Main Stand', ja: 'メインスタンド', vi: 'Khán đài chính' },
          raceDate: '2026-05-31',
          seatLabels: ['A1'],
          unitMinor: 5000,
          quantity: 1,
          totalMinor: 5000,
        },
      ],
      totals: { currency: 'JPY', netMinor: 4545, taxMinor: 455, totalMinor: 5000, taxRateBps: 1000 },
      payment: {
        gateway: 'simulator',
        methodLabel: { en: 'Card', ja: 'カード', vi: 'Thẻ' },
        cardBrand: 'visa',
        cardLast4: '4242',
        status: 'paid',
        paidAt: '2026-05-01T00:00:00Z',
        transactionRef: 'tx_123456',
      },
      refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    },
  };
}

describe('PDF invoice sanitization and injection', () => {
  it('strips CRLF, null bytes, control chars, and bidi overrides in sanitizePdfText', () => {
    const dirty = 'A\r\nB\u0000C\u0007D\u202Eevil\u2028line\u2029sep';
    const clean = sanitizePdfText(dirty);
    expect(clean).not.toMatch(/[\r\n\u0000\u0007\u202E\u2028\u2029]/);
    expect(clean).toBe('A BCDevil line sep');
  });

  it('produces a valid PDF without raw injected PDF objects when buyer fields contain delimiters and CRLF', async () => {
    const inv = makeInvoice({
      buyerName: ') Tj /JS (app.alert(1)) ( \r\nendstream\n/Type /Action',
      companyName: '((nested))\\escape\u0000\u202Etest',
      address: 'X'.repeat(500),
      taxId: '123\r\n/OpenAction << /S /JavaScript >>',
    });
    const bytes = await renderInvoicePdf(inv, 'en', {
      verifyBaseUrl: 'https://royal-racing.example',
      verifySecret: SECRET,
    });
    const text = Buffer.from(bytes).toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).not.toContain('/JS (app.alert(1))');
    expect(text).not.toContain('/Type /Action');
    expect(text).not.toContain('/OpenAction');
  });

  it('truncates excessively long verify URLs safely without throwing', () => {
    const out = formatShortVerifyUrl(`https://royal-racing.example/${'a'.repeat(500)}`, 120, (s) => s.length * 6);
    expect(out.length).toBeLessThan(120);
  });
});
