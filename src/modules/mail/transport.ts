import nodemailer from 'nodemailer';
import type { Mailer, MailMessage } from './templates';

export interface SmtpMailerConfig {
  smtpUrl: string;
  from: string;
}

export function createSmtpMailer(config: SmtpMailerConfig): Mailer {
  const transporter = nodemailer.createTransport(config.smtpUrl);
  return {
    async send(mail: MailMessage): Promise<void> {
      await transporter.sendMail({
        from: config.from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
    },
  };
}
