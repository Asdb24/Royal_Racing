export { raceAlertMail, type RaceAlertMailInput } from './alert-mails';
export { formatMailDateTime } from './format-datetime';
export { isSuppressedDemoEmail } from './guard';
export { createOutboxHandlers, type OutboxHandlerDeps } from './handlers';
export {
  LATE_MAIL_REASONS,
  lateRefundMail,
  orderPaidMail,
  ticketCancelledMail,
  type LateMailReason,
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
export {
  transferAcceptedMail,
  transferCancelledMail,
  transferInviteMail,
  transferRecalledMail,
  transferReturnedMail,
  type TransferCancelledMailData,
  type TransferInviteMailData,
  type TransferMailContext,
} from './transfer-mails';
export {
  waitlistCancelledMail,
  waitlistOfferMail,
  waitlistSkippedMail,
  type WaitlistCancelledMailData,
  type WaitlistOfferMailData,
  type WaitlistSkippedMailData,
} from './waitlist-mails';
export { resaleSoldMail, type ResaleSoldMailData } from './resale-mails';
