import { escapeHtml, type MailContent, type MailLocale } from './templates';

export interface OrderPaidMailData {
  name: string;
  orderCode: string;
  invoiceNumber: string;
  totalFormatted: string;
  venueName: string;
  raceDate: string;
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
  en: 'DEMO — Portfolio project. No real tickets or payments.',
  ja: 'DEMO — ポートフォリオ用デモサイトです。実際の販売・決済ではありません。',
  vi: 'DEMO — Bản demo portfolio. Không bán vé hoặc thu tiền thật.',
};

const LATE_REASON_TEXT: Record<MailLocale, Record<string, string>> = {
  en: {
    seats_taken: 'Another buyer claimed one or more seats after your hold expired.',
    ticket_limit_exceeded: 'Issuing these tickets would exceed the per-day ticket limit.',
    sales_closed: 'Ticket sales for this race day had already closed.',
    order_cancelled: 'This order was replaced by a new seat selection.',
    add_on_sold_out: 'An add-on in your order sold out after your hold expired.',
    amount_mismatch: 'The payment amount did not match the order total.',
    duplicate_payment: 'This order was already paid.',
  },
  ja: {
    seats_taken: '仮予約の期限切れ後に、他のお客様が同じ座席を確保されました。',
    ticket_limit_exceeded: '1日あたりの購入上限枚数を超えるため発券できませんでした。',
    sales_closed: '対象開催日の販売はすでに終了していました。',
    order_cancelled: '別の座席選択によりこのご注文は取り消されていました。',
    add_on_sold_out: '仮予約の期限切れ後に、オプションサービスが売り切れました。',
    amount_mismatch: 'お支払い金額がご注文金額と一致しませんでした。',
    duplicate_payment: 'このご注文はすでにお支払い済みです。',
  },
  vi: {
    seats_taken: 'Có khách khác đã giữ ghế sau khi thời gian giữ chỗ của bạn hết hạn.',
    ticket_limit_exceeded: 'Xuất vé này sẽ vượt quá giới hạn số vé mỗi ngày.',
    sales_closed: 'Ngày đua đã đóng bán vé.',
    order_cancelled: 'Đơn này đã được thay bằng lần chọn ghế khác.',
    add_on_sold_out: 'Dịch vụ kèm trong đơn đã hết suất sau khi hết giờ giữ ghế.',
    amount_mismatch: 'Số tiền thanh toán không khớp tổng tiền đơn hàng.',
    duplicate_payment: 'Đơn hàng này đã được thanh toán trước đó.',
  },
};

export function orderPaidMail(locale: MailLocale, data: OrderPaidMailData): MailContent {
  const safeOrder = stripHeaderBreaks(data.orderCode);
  const name = stripHeaderBreaks(data.name);
  const codesText = data.ticketCodes.join(', ');
  const copy = {
    en: {
      subject: `Your Royal Racing tickets (${safeOrder})`,
      greeting: `Hello ${name},`,
      lead: `Your payment for order ${data.orderCode} (${data.totalFormatted}) is confirmed.`,
      detail: `${data.venueName} · ${data.raceDate} · Invoice ${data.invoiceNumber}`,
      tickets: `Tickets: ${codesText}`,
      attach: 'Your invoice PDF and calendar file (.ics) are attached.',
      cta: 'View my tickets',
    },
    ja: {
      subject: `【Royal Racing】ご注文確定のご案内（${safeOrder}）`,
      greeting: `${name} 様`,
      lead: `ご注文 ${data.orderCode}（${data.totalFormatted}）のお支払いが確定しました。`,
      detail: `${data.venueName}・${data.raceDate}・請求書 ${data.invoiceNumber}`,
      tickets: `チケット番号：${codesText}`,
      attach: '請求書PDFとカレンダーファイル（.ics）を添付しています。',
      cta: 'チケットを確認する',
    },
    vi: {
      subject: `Vé Royal Racing của bạn (${safeOrder})`,
      greeting: `Xin chào ${name},`,
      lead: `Thanh toán cho đơn ${data.orderCode} (${data.totalFormatted}) đã được xác nhận.`,
      detail: `${data.venueName} · ${data.raceDate} · Hoá đơn ${data.invoiceNumber}`,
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
  const reasonLine = LATE_REASON_TEXT[locale][data.reason] ?? LATE_REASON_TEXT[locale].seats_taken!;
  const copy = {
    en: {
      subject: `Full refund issued for order ${safeOrder}`,
      greeting: `Hello ${name},`,
      lead: `We received your payment for order ${data.orderCode}, but could not issue tickets.`,
      refund: `A full refund of ${data.amountFormatted} has been queued to your original payment method. Demo refunds complete immediately; card issuers typically settle within 5–10 business days.`,
      cta: 'View order details',
    },
    ja: {
      subject: `【Royal Racing】全額返金のご案内（${safeOrder}）`,
      greeting: `${name} 様`,
      lead: `ご注文 ${data.orderCode} のお支払いを受領しましたが、発券できませんでした。`,
      refund: `${data.amountFormatted} の全額を元のお支払い方法へ返金手配しました。通常5〜10営業日以内に反映されます。`,
      cta: '注文詳細を確認する',
    },
    vi: {
      subject: `Hoàn tiền 100% cho đơn ${safeOrder}`,
      greeting: `Xin chào ${name},`,
      lead: `Chúng tôi đã nhận tiền cho đơn ${data.orderCode} nhưng không thể xuất vé.`,
      refund: `Khoản hoàn 100% (${data.amountFormatted}) đã được xếp lịch về phương thức thanh toán ban đầu, thường nhận được trong 5–10 ngày làm việc.`,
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
  const copy = {
    en: {
      subject: `Ticket cancellation confirmed (${safeOrder})`,
      greeting: `Hello ${name},`,
      lead: `Ticket ${data.ticketCode} on order ${data.orderCode} has been cancelled.`,
      refund: `Refund amount: ${data.refundFormatted}${adjNote}.`,
      cta: 'View my tickets',
    },
    ja: {
      subject: `【Royal Racing】チケットキャンセル完了（${safeOrder}）`,
      greeting: `${name} 様`,
      lead: `ご注文 ${data.orderCode} のチケット（${data.ticketCode}）をキャンセルしました。`,
      refund: `返金額：${data.refundFormatted}${adjNote}`,
      cta: 'チケット一覧を見る',
    },
    vi: {
      subject: `Đã huỷ vé (${safeOrder})`,
      greeting: `Xin chào ${name},`,
      lead: `Vé ${data.ticketCode} thuộc đơn ${data.orderCode} đã được huỷ.`,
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
