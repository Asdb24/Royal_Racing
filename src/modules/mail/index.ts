export { isSuppressedDemoEmail } from './guard';
export { createOutboxHandlers, type OutboxHandlerDeps } from './handlers';
export {
  lateRefundMail,
  orderPaidMail,
  ticketCancelledMail,
  type LateRefundMailData,
  type OrderPaidMailData,
  type TicketCancelledMailData,
} from './order-templates';
export {
  duplicateSignUpMail,
  escapeHtml,
  resetMail,
  verifyMail,
  type ActionMailInput,
  type DuplicateSignUpMailInput,
  type MailAttachment,
  type MailContent,
  type Mailer,
  type MailLocale,
  type MailMessage,
} from './templates';
export { createSmtpMailer, type SmtpMailerConfig } from './transport';
