import type { MailLocale } from './templates';

export interface TransferCopyBlock {
  subject: string;
  lines: string[];
  cta?: string;
}

export const DEMO_FOOTER: Record<MailLocale, string> = {
  en: 'DEMO: Portfolio project. No real tickets or payments.',
  ja: 'DEMO: ポートフォリオ用デモサイトです。実際の販売・決済ではありません。',
  vi: 'DEMO: Bản demo portfolio. Không bán vé hoặc thu tiền thật.',
};

export function acceptedCopy(
  locale: MailLocale,
  recipient: 'sender' | 'recipient',
  event: string,
  date: string,
  seat: string,
): TransferCopyBlock {
  const byRecipient = {
    sender: {
      en: { subject: 'Your ticket transfer was accepted', lines: [`Your ticket for ${event} (${date}, ${seat}) was accepted.`, 'Your old ticket code and QR code no longer work. If the race day is cancelled, refunds still return to you.'], cta: 'View my tickets' },
      ja: { subject: '【Royal Racing】チケットの譲渡が完了しました', lines: [`${event}（${date}・${seat}）のチケット譲渡が完了しました。`, '以前のチケット番号とQRコードは無効になりました。開催中止時の返金はご購入者様へ行われます。'], cta: 'マイチケットを開く' },
      vi: { subject: 'Vé của bạn đã được nhận', lines: [`Vé ${event} (${date}, ${seat}) đã được người nhận xác nhận.`, 'Mã vé và QR cũ đã vô hiệu. Tiền hoàn nếu huỷ ngày đua vẫn về tài khoản của bạn.'], cta: 'Xem vé của tôi' },
    },
    recipient: {
      en: { subject: 'Ticket added to your account', lines: [`You accepted a ticket for ${event} (${date}, ${seat}).`, 'Open My Tickets to view your new ticket code and QR code.'], cta: 'Open my tickets' },
      ja: { subject: '【Royal Racing】チケットを受け取りました', lines: [`${event}（${date}・${seat}）のチケットを受け取りました。`, 'マイチケットより新しいチケット番号とQRコードをご確認ください。'], cta: 'マイチケットを開く' },
      vi: { subject: 'Bạn đã nhận vé thành công', lines: [`Bạn đã nhận vé ${event} (${date}, ${seat}).`, 'Mở Vé của tôi để xem mã vé và QR mới.'], cta: 'Mở vé của tôi' },
    },
  };
  return byRecipient[recipient][locale];
}

export function returnedCopy(
  locale: MailLocale,
  recipient: 'sender' | 'recipient',
  event: string,
  date: string,
  seat: string,
): TransferCopyBlock {
  const byRecipient = {
    sender: {
      en: { subject: 'A transferred ticket was returned to you', lines: [`The ticket for ${event} (${date}, ${seat}) was returned to your account.`, 'A new ticket code and QR code are ready in My Tickets.'], cta: 'Open my tickets' },
      ja: { subject: '【Royal Racing】譲渡チケット返却のお知らせ', lines: [`譲渡していたチケット（${event}・${date}・${seat}）が返却されました。`, 'マイチケットに新しいチケット番号とQRコードが表示されています。'], cta: 'マイチケットを開く' },
      vi: { subject: 'Vé đã chuyển được trả lại tài khoản của bạn', lines: [`Vé ${event} (${date}, ${seat}) đã được trả lại tài khoản của bạn.`, 'Mã vé và QR mới đã sẵn sàng trong mục Vé của tôi.'], cta: 'Mở vé của tôi' },
    },
    recipient: {
      en: { subject: 'You returned a ticket', lines: [`You returned the ticket for ${event} (${date}, ${seat}).`, 'Your old ticket code and QR code no longer work.'], cta: 'Open my tickets' },
      ja: { subject: '【Royal Racing】チケット返却完了', lines: [`${event}（${date}・${seat}）のチケットを返却しました。`, '以前のチケット番号とQRコードは無効となりました。'], cta: 'マイチケットを開く' },
      vi: { subject: 'Bạn đã trả lại vé', lines: [`Bạn đã trả vé ${event} (${date}, ${seat}).`, 'Mã vé và QR cũ đã vô hiệu.'], cta: 'Mở vé của tôi' },
    },
  };
  return byRecipient[recipient][locale];
}

export function cancelledCopy(
  locale: MailLocale,
  key: 'declined' | 'expired' | 'admin' | 'race_day_cancelled' | 'holder' | 'pending_recipient',
  event: string,
  date: string,
  seat: string,
): TransferCopyBlock {
  const table = {
    declined: {
      en: { subject: 'Transfer invite declined', lines: [`The recipient declined your transfer for ${event} (${date}, ${seat}).`, 'Your ticket is active again.'] },
      ja: { subject: '【Royal Racing】チケット譲渡辞退のお知らせ', lines: [`受け取り側が譲渡（${event}・${date}・${seat}）を辞退しました。`, 'チケットは再びご利用いただけます。'] },
      vi: { subject: 'Lời mời chuyển vé bị từ chối', lines: [`Người nhận đã từ chối vé ${event} (${date}, ${seat}).`, 'Vé của bạn đã hoạt động lại.'] },
    },
    expired: {
      en: { subject: 'Transfer invite expired', lines: [`Your transfer invite for ${event} (${date}, ${seat}) expired.`, 'Your ticket is active again.'] },
      ja: { subject: '【Royal Racing】チケット譲渡期限切れのお知らせ', lines: [`譲渡（${event}・${date}・${seat}）の有効期限が切れました。`, 'チケットは再びご利用いただけます。'] },
      vi: { subject: 'Lời mời chuyển vé đã hết hạn', lines: [`Lời mời chuyển vé ${event} (${date}, ${seat}) đã hết hạn.`, 'Vé của bạn đã hoạt động lại.'] },
    },
    admin: {
      en: { subject: 'Ticket cancelled by organiser', lines: [`Your ticket for ${event} (${date}, ${seat}) was cancelled.`, 'Any refund goes to the original buyer.'] },
      ja: { subject: '【Royal Racing】チケット取り消しのお知らせ', lines: [`お持ちのチケット（${event}・${date}・${seat}）は取り消されました。`, '返金はご購入者様へ手続きされます。'] },
      vi: { subject: 'Vé đã bị ban tổ chức huỷ', lines: [`Vé ${event} (${date}, ${seat}) đã bị ban tổ chức huỷ.`, 'Tiền hoàn (nếu có) về người mua gốc.'] },
    },
    race_day_cancelled: {
      en: { subject: 'Race day cancelled', lines: [`Your ticket for ${event} (${date}, ${seat}) was cancelled because the race day was cancelled.`, 'Any refund goes to the original buyer.'] },
      ja: { subject: '【Royal Racing】開催中止のお知らせ', lines: [`開催中止のため、チケット（${event}・${date}・${seat}）は取り消されました。`, '返金はご購入者様へ手続きされます。'] },
      vi: { subject: 'Ngày đua đã bị huỷ', lines: [`Vé ${event} (${date}, ${seat}) đã bị huỷ do ngày đua bị huỷ.`, 'Tiền hoàn (nếu có) về người mua gốc.'] },
    },
    holder: {
      en: { subject: 'Your held ticket was cancelled', lines: [`Your held ticket for ${event} (${date}, ${seat}) was cancelled by the organiser.`, 'Any refund goes to the original buyer.'] },
      ja: { subject: '【Royal Racing】保有チケット取り消しのお知らせ', lines: [`お持ちのチケット（${event}・${date}・${seat}）は取り消されました。`, '返金はご購入者様へ手続きされます。'] },
      vi: { subject: 'Vé bạn đang giữ đã bị huỷ', lines: [`Vé ${event} (${date}, ${seat}) đã bị ban tổ chức huỷ.`, 'Tiền hoàn (nếu có) về người mua gốc.'] },
    },
    pending_recipient: {
      en: { subject: 'Pending transfer invite cancelled', lines: [`The pending transfer invite for ${event} (${date}, ${seat}) is no longer valid.`] },
      ja: { subject: '【Royal Racing】譲渡手続き中止のお知らせ', lines: [`譲渡手続き中のご案内（${event}・${date}・${seat}）は無効となりました。`] },
      vi: { subject: 'Lời mời chuyển vé đã hết hiệu lực', lines: [`Lời mời chuyển vé ${event} (${date}, ${seat}) không còn hiệu lực.`] },
    },
  };
  return table[key][locale];
}
