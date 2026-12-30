import { formatShortDate } from '@/lib/dates';
import { LATE_MAIL_REASONS, LATE_REASON_TEXT, type LateMailReason } from './late-reasons';
import { escapeHtml, type MailContent, type MailLocale } from './templates';

export { LATE_MAIL_REASONS, type LateMailReason };

export interface OrderPaidMailData {
  name: string;
  orderCode: string;
  invoiceNumber: string;
  totalFormatted: string;
  venueName: string;
  raceDate: string;
  raceDates?: string[];
  ticketCodes: string[];
  ticketsUrl: string;
}

export interface LateRefundMailData {
  name: string;
  orderCode: string;
  amountFormatted: string;
  reason: string;
  ordersUrl: string;
}

export interface TicketCancelledMailData {
  name: string;
  orderCode: string;
  ticketCode: string;
  ticketCodes?: string[];
  refundFormatted: string;
  adjustmentNumber?: string | null;
  ticketsUrl: string;
}

function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim();
}

function wrapHtml(locale: MailLocale, paragraphs: string[], footer: string): string {
  return [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    '<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>',
    ...paragraphs,
    `<p style="margin:16px 0 0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(footer)}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
}

const DEMO_FOOTER: Record<MailLocale, string> = {
  en: 'DEMO: Portfolio project. No real tickets or payments.',
  ja: 'DEMO: ポートフォリオ用デモサイトです。実際の販売・決済ではありません。',
  vi: 'DEMO: Bản demo portfolio. Không bán vé hoặc thu tiền thật.',
};

function formatOrderDates(raceDate: string, raceDates: string[] | undefined, locale: MailLocale): string {
  if (!raceDates || raceDates.length <= 1) return raceDate;
  const formatted = raceDates.map((d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? formatShortDate(d, locale) : d));
  return formatted.join(locale === 'ja' ? '・' : locale === 'vi' ? ', ' : '; ');
}

export function orderPaidMail(locale: MailLocale, data: OrderPaidMailData): MailContent {
  const safeOrder = stripHeaderBreaks(data.orderCode);
  const name = stripHeaderBreaks(data.name);
  const codesText = data.ticketCodes.join(', ');
  const dateLabel = formatOrderDates(data.raceDate, data.raceDates, locale);
  const copy = {
    en: {
      subject: `Your Royal Racing tickets (${safeOrder})`,
      greeting: `Hello ${name},`,
      lead: `Your payment for order ${data.orderCode} (${data.totalFormatted}) is confirmed.`,
      detail: `${data.venueName} · ${dateLabel} · Invoice ${data.invoiceNumber}`,
      tickets: `Tickets: ${codesText}`,
      attach: 'Your invoice PDF and calendar file (.ics) are attached.',
      cta: 'View my tickets',
    },
    ja: {
      subject: `【Royal Racing】ご注文確定のご案内（${safeOrder}）`,
      greeting: `${name} 様`,
      lead: `ご注文 ${data.orderCode}（${data.totalFormatted}）のお支払いが確定しました。`,
      detail: `${data.venueName}・${dateLabel}・請求書 ${data.invoiceNumber}`,
      tickets: `チケット番号：${codesText}`,
      attach: '請求書PDFとカレンダーファイル（.ics）を添付しています。',
      cta: 'チケットを確認する',
    },
    vi: {
      subject: `Vé Royal Racing của bạn (${safeOrder})`,
      greeting: `Xin chào ${name},`,
      lead: `Thanh toán cho đơn ${data.orderCode} (${data.totalFormatted}) đã được xác nhận.`,
      detail: `${data.venueName} · ${dateLabel} · Hoá đơn ${data.invoiceNumber}`,
      tickets: `Mã vé: ${codesText}`,
      attach: 'Hoá đơn PDF và tệp lịch (.ics) được đính kèm theo thư này.',
      cta: 'Xem vé của tôi',
    },
  }[locale];

  const text = [copy.greeting, '', copy.lead, copy.detail, copy.tickets, copy.attach, `${copy.cta}: ${data.ticketsUrl}`, '', DEMO_FOOTER[locale]].join('\n');
  const html = wrapHtml(
    locale,
    [
      `<p style="margin:0 0 12px;">${escapeHtml(copy.greeting)}</p>`,
      `<p style="margin:0 0 12px;">${escapeHtml(copy.lead)}</p>`,
      `<p style="margin:0 0 8px;">${escapeHtml(copy.detail)}</p>`,
      `<p style="margin:0 0 12px;">${escapeHtml(copy.tickets)}</p>`,
      `<p style="margin:0 0 16px;">${escapeHtml(copy.attach)}</p>`,
      `<p style="margin:0;"><a href="${escapeHtml(data.ticketsUrl)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(copy.cta)}</a></p>`,
    ],
    DEMO_FOOTER[locale],
  );
  return { subject: copy.subject, text, html };
}

export function lateRefundMail(locale: MailLocale, data: LateRefundMailData): MailContent {
  const safeOrder = stripHeaderBreaks(data.orderCode);
  const name = stripHeaderBreaks(data.name);
  const reasonLine =
    LATE_REASON_TEXT[locale][data.reason as LateMailReason] ?? LATE_REASON_TEXT[locale].seats_taken;
  const copy = {
    en: {
      subject: `Full refund issued for order ${safeOrder}`,
      greeting: `Hello ${name},`,
      lead: `We received your payment for order ${data.orderCode}, but could not issue tickets.`,
      refund: `A full refund of ${data.amountFormatted} has been queued to your original payment method. Demo refunds complete immediately; card issuers typically settle within 5 to 10 business days.`,
      cta: 'View order details',
    },
    ja: {
      subject: `【Royal Racing】全額返金のご案内（${safeOrder}）`,
      greeting: `${name} 様`,
      lead: `ご注文 ${data.orderCode} のお支払いを受領しましたが、発券できませんでした。`,
      refund: `${data.amountFormatted} の全額を元のお支払い方法へ返金手配しました。デモ返金は即時に完了します。カード会社での反映は通常5〜10営業日ほどかかります。`,
      cta: '注文詳細を確認する',
    },
    vi: {
      subject: `Hoàn tiền 100% cho đơn ${safeOrder}`,
      greeting: `Xin chào ${name},`,
      lead: `Chúng tôi đã nhận tiền cho đơn ${data.orderCode} nhưng không thể xuất vé.`,
      refund: `Khoản hoàn 100% (${data.amountFormatted}) đã được xếp lịch về phương thức thanh toán ban đầu. Hoàn tiền demo hoàn tất ngay; ngân hàng phát hành thẻ thường xử lý trong 5 đến 10 ngày làm việc.`,
      cta: 'Xem chi tiết đơn hàng',
    },
  }[locale];

  const text = [copy.greeting, '', copy.lead, reasonLine, copy.refund, `${copy.cta}: ${data.ordersUrl}`, '', DEMO_FOOTER[locale]].join('\n');
  const html = wrapHtml(
    locale,
    [
      `<p style="margin:0 0 12px;">${escapeHtml(copy.greeting)}</p>`,
      `<p style="margin:0 0 12px;">${escapeHtml(copy.lead)}</p>`,
      `<p style="margin:0 0 12px;">${escapeHtml(reasonLine)}</p>`,
      `<p style="margin:0 0 16px;">${escapeHtml(copy.refund)}</p>`,
      `<p style="margin:0;"><a href="${escapeHtml(data.ordersUrl)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(copy.cta)}</a></p>`,
    ],
    DEMO_FOOTER[locale],
  );
  return { subject: copy.subject, text, html };
}

export function ticketCancelledMail(locale: MailLocale, data: TicketCancelledMailData): MailContent {
  const safeOrder = stripHeaderBreaks(data.orderCode);
  const name = stripHeaderBreaks(data.name);
  const adjNote = data.adjustmentNumber ? ` (${data.adjustmentNumber})` : '';
  const codes = data.ticketCodes && data.ticketCodes.length > 0 ? data.ticketCodes : [data.ticketCode].filter(Boolean);
  const plural = codes.length > 1;
  const singleCode = codes[0] ?? data.ticketCode;
  const codesText = codes.join(', ');
  const copy = {
    en: {
      subject: plural ? `Tickets cancelled (${safeOrder})` : `Ticket cancellation confirmed (${safeOrder})`,
      greeting: `Hello ${name},`,
      lead: plural
        ? `${codes.length} tickets (${codesText}) on order ${data.orderCode} have been cancelled.`
        : `Ticket ${singleCode} on order ${data.orderCode} has been cancelled.`,
      refund: `Refund amount: ${data.refundFormatted}${adjNote}.`,
      cta: 'View my tickets',
    },
    ja: {
      subject: `【Royal Racing】チケットキャンセル完了（${safeOrder}）`,
      greeting: `${name} 様`,
      lead: plural
        ? `ご注文 ${data.orderCode} のチケット${codes.length}枚（${codesText}）をキャンセルしました。`
        : `ご注文 ${data.orderCode} のチケット（${singleCode}）をキャンセルしました。`,
      refund: `返金額：${data.refundFormatted}${adjNote}`,
      cta: 'チケット一覧を見る',
    },
    vi: {
      subject: plural ? `Đã huỷ ${codes.length} vé (${safeOrder})` : `Đã huỷ vé (${safeOrder})`,
      greeting: `Xin chào ${name},`,
      lead: plural
        ? `${codes.length} vé (${codesText}) thuộc đơn ${data.orderCode} đã được huỷ.`
        : `Vé ${singleCode} thuộc đơn ${data.orderCode} đã được huỷ.`,
      refund: `Số tiền hoàn: ${data.refundFormatted}${adjNote}.`,
      cta: 'Xem vé của tôi',
    },
  }[locale];

  const text = [copy.greeting, '', copy.lead, copy.refund, `${copy.cta}: ${data.ticketsUrl}`, '', DEMO_FOOTER[locale]].join('\n');
  const html = wrapHtml(
    locale,
    [
      `<p style="margin:0 0 12px;">${escapeHtml(copy.greeting)}</p>`,
      `<p style="margin:0 0 12px;">${escapeHtml(copy.lead)}</p>`,
      `<p style="margin:0 0 16px;">${escapeHtml(copy.refund)}</p>`,
      `<p style="margin:0;"><a href="${escapeHtml(data.ticketsUrl)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(copy.cta)}</a></p>`,
    ],
    DEMO_FOOTER[locale],
  );
  return { subject: copy.subject, text, html };
}
