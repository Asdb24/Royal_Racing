import nodemailer, { type Transporter } from 'nodemailer';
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
  const transporter = getTransporter(config.smtpUrl);
  return {
    async send(mail: MailMessage): Promise<void> {
      await transporter.sendMail({
        from: config.from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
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
