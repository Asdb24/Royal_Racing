import { describe, expect, it } from 'vitest';
import { LATE_MAIL_REASONS, lateRefundMail, orderPaidMail, ticketCancelledMail } from './order-templates';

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
      expect(m.subject).not.toMatch(/[\u2013\u2014]/);
      expect(m.text).not.toMatch(/[\u2013\u2014]/);
      expect(m.html).not.toMatch(/[\u2013\u2014]/);
    }
    expect(late.text).toMatch(/5 to 10|5〜10|5 đến 10/);
    expect(late.text).toMatch(/Demo refunds complete immediately|デモ返金は即時に完了|Hoàn tiền demo hoàn tất ngay/);
  });

  it('blocks HTML injection and CRLF header injection', () => {
    const mail = orderPaidMail('en', {
      name: 'Bad<script>alert(1)</script>\r\nBcc:evil@x.com',
      orderCode: 'RR23456789\r\nX-Injected:1', invoiceNumber: 'RR-2026-000001',
      totalFormatted: '$100', venueName: 'Churchill', raceDate: '2027-05-01',
      ticketCodes: ['T23456789ABC'], ticketsUrl: 'http://localhost:3000/tickets',
    });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });
});

describe('multi-day, plural, and late reason order mails', () => {
  it.each(['en', 'ja', 'vi'] as const)('formats multi-day raceDates in orderPaidMail (%s)', (locale) => {
    const mail = orderPaidMail(locale, {
      name: 'Alice', orderCode: 'RR23456789', invoiceNumber: 'RR-2026-000001',
      totalFormatted: '¥6,600', venueName: 'Tokyo Racecourse', raceDate: '2027-06-05',
      raceDates: ['2027-06-05', '2027-06-06'],
      ticketCodes: ['T23456789ABC', 'T23456789ABD'], ticketsUrl: 'http://localhost:3000/tickets',
    });
    const expected = locale === 'en' ? 'Jun 5, 2027; Jun 6, 2027' : locale === 'ja' ? '2027年6月5日・2027年6月6日' : '05/06/2027, 06/06/2027';
    expect(mail.text).toContain(expected);
    expect(mail.text).not.toMatch(/[\u2013\u2014]/);
  });

  it.each(['en', 'ja', 'vi'] as const)('uses plural wording for multiple ticketCodes in ticketCancelledMail (%s)', (locale) => {
    const mail = ticketCancelledMail(locale, {
      name: 'Alice', orderCode: 'RR23456789', ticketCode: 'T23456789ABC, T23456789ABD',
      ticketCodes: ['T23456789ABC', 'T23456789ABD'], refundFormatted: '¥3,300',
      adjustmentNumber: 'RR-2026-000002', ticketsUrl: 'http://localhost:3000/tickets',
    });
    if (locale === 'en') {
      expect(mail.subject).toBe('Tickets cancelled (RR23456789)');
      expect(mail.text).toContain('2 tickets (T23456789ABC, T23456789ABD)');
    } else if (locale === 'ja') {
      expect(mail.text).toContain('チケット2枚（T23456789ABC, T23456789ABD）');
    } else {
      expect(mail.subject).toBe('Đã huỷ 2 vé (RR23456789)');
      expect(mail.text).toContain('2 vé (T23456789ABC, T23456789ABD)');
    }
    expect(mail.subject).not.toMatch(/[\u2013\u2014]/);
    expect(mail.text).not.toMatch(/[\u2013\u2014]/);
  });

  it.each(['en', 'ja', 'vi'] as const)('renders all 14 late refund reasons uniquely in %s without em dashes', (locale) => {
    const seen = new Set<string>();
    for (const reason of LATE_MAIL_REASONS) {
      const mail = lateRefundMail(locale, {
        name: 'Alice', orderCode: 'RR23456789', amountFormatted: '¥3,300',
        reason, ordersUrl: 'http://localhost:3000/orders/RR23456789',
      });
      const reasonLine = mail.text.split('\n')[3] ?? '';
      expect(reasonLine.length, `${locale}:${reason}`).toBeGreaterThan(0);
      expect(seen.has(reasonLine), `${locale}:${reason} duplicated`).toBe(false);
      seen.add(reasonLine);
      expect(mail.text, `${locale}:${reason}`).not.toContain('\u2014');
      expect(mail.html, `${locale}:${reason}`).not.toContain('\u2014');
    }
    expect(LATE_MAIL_REASONS).toHaveLength(14);
  });
});
