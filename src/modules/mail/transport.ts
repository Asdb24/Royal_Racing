import nodemailer, { type Transporter } from 'nodemailer';
import { logEvent } from '@/lib/logger';
import { isSuppressedDemoEmail } from './guard';
import type { Mailer, MailMessage } from './templates';

export interface SmtpMailerConfig {
  smtpUrl: string;
  from: string;
}

const transporterCache = new Map<string, Transporter>();

function getTransporter(smtpUrl: string): Transporter {
  let cached = transporterCache.get(smtpUrl);
  if (!cached) {
    cached = nodemailer.createTransport({
      url: smtpUrl,
      pool: true,
      maxConnections: 3,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    transporterCache.set(smtpUrl, cached);
  }
  return cached;
}

export function createSmtpMailer(config: SmtpMailerConfig): Mailer {
  return {
    async send(mail: MailMessage): Promise<void> {
      if (isSuppressedDemoEmail(mail.to)) {
        logEvent('info', 'mail.suppressed_invalid', { suppressed: true });
        return;
      }
      const transporter = getTransporter(config.smtpUrl);
      await transporter.sendMail({
        from: config.from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(mail.headers ? { headers: mail.headers } : {}),
        ...(mail.attachments && mail.attachments.length > 0
          ? {
              attachments: mail.attachments.map((att) => ({
                filename: att.filename,
                content:
                  typeof att.content === 'string' ? att.content : Buffer.from(att.content),
                contentType: att.contentType,
              })),
            }
          : {}),
      });
    },
  };
}
