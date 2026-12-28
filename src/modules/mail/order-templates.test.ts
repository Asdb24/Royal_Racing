import { describe, expect, it } from 'vitest';
import { lateRefundMail, orderPaidMail, ticketCancelledMail } from './order-templates';

describe('transactional order mail templates', () => {
  it.each(['en', 'ja', 'vi'] as const)('renders orderPaidMail, lateRefundMail, and ticketCancelledMail in %s', (locale) => {
    const paid = orderPaidMail(locale, {
      name: 'Alice', orderCode: 'RR23456789', invoiceNumber: 'RR-2026-000001',
      totalFormatted: '¥3,300', venueName: 'Tokyo Racecourse', raceDate: '2027-05-30',
      ticketCodes: ['T23456789ABC'], ticketsUrl: 'http://localhost:3000/tickets',
    });
    const late = lateRefundMail(locale, {
      name: 'Alice', orderCode: 'RR23456789', amountFormatted: '¥3,300',
      reason: 'seats_taken', ordersUrl: 'http://localhost:3000/orders/RR23456789',
    });
    const cancel = ticketCancelledMail(locale, {
      name: 'Alice', orderCode: 'RR23456789', ticketCode: 'T23456789ABC',
      refundFormatted: '¥1,650', adjustmentNumber: 'RR-2026-000002',
      ticketsUrl: 'http://localhost:3000/tickets',
    });
    for (const m of [paid, late, cancel]) {
      expect(m.subject.length).toBeGreaterThan(0);
      expect(m.text).toContain('DEMO');
      expect(m.html).toContain('DEMO');
      expect(m.text).toContain('RR23456789');
    }
    expect(late.text).toMatch(/5–10|5〜10/);
  });

  it('blocks HTML injection and CRLF header injection', () => {
    const mail = orderPaidMail('en', {
      name: 'Bad<script>alert(1)</script>\r\nBcc:evil@x.com',
      orderCode: 'RR23456789\r\nX-Injected:1',
      invoiceNumber: 'RR-2026-000001',
      totalFormatted: '$100',
      venueName: 'Churchill',
      raceDate: '2027-05-01',
      ticketCodes: ['T23456789ABC'],
      ticketsUrl: 'http://localhost:3000/tickets',
    });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });
});
