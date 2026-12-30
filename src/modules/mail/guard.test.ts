import { describe, expect, it, vi } from 'vitest';
import { isSuppressedDemoEmail } from './guard';
import { createSmtpMailer } from './transport';

const sendMailMock = vi.fn(async () => ({}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: sendMailMock,
    })),
  },
}));

describe('mail .invalid demo email guard', () => {
  it('identifies .invalid addresses including display-name format and case variants', () => {
    expect(isSuppressedDemoEmail('visitor@demo.royal-racing.invalid')).toBe(true);
    expect(isSuppressedDemoEmail('Demo Visitor <abc@demo.INVALID>')).toBe(true);
    expect(isSuppressedDemoEmail('a@invalid')).toBe(true);
    expect(isSuppressedDemoEmail('a@invalid.')).toBe(true);
    expect(isSuppressedDemoEmail('alice@example.com')).toBe(false);
    expect(isSuppressedDemoEmail('invalid@example.com')).toBe(false);
    expect(isSuppressedDemoEmail('alice@invalid.example.com')).toBe(false);
    expect(isSuppressedDemoEmail('')).toBe(false);
  });

  it('never calls SMTP transport for .invalid recipients', async () => {
    sendMailMock.mockClear();
    const mailer = createSmtpMailer({
      smtpUrl: 'smtp://127.0.0.1:1025',
      from: 'Royal Racing <noreply@royal-racing.example>',
    });

    await mailer.send({
      to: 'demo-visitor-1@demo.royal-racing.invalid',
      subject: 'Order confirmed',
      text: 'body',
      html: '<p>body</p>',
    });
    expect(sendMailMock).not.toHaveBeenCalled();

    await mailer.send({
      to: 'alice@example.com',
      subject: 'Order confirmed',
      text: 'body',
      html: '<p>body</p>',
    });
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });
});
