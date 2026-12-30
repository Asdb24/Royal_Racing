import { escapeHtml, stripHeaderBreaks, type MailContent, type MailLocale } from './templates';

export interface ResaleSoldMailData {
  name: string;
  orderCode: string;
  ticketCode: string;
  amountFormatted: string;
  adjustmentNumber: string | null;
  orderUrl: string;
  isDemo?: boolean;
}

const DEMO_FOOTER: Record<MailLocale, string> = {
  en: 'DEMO: Portfolio project. No real tickets or payments.',
  ja: 'DEMO: ポートフォリオ用デモサイトです。実際の販売・決済ではありません。',
  vi: 'DEMO: Bản demo portfolio. Không bán vé hoặc thu tiền thật.',
};

const COPY: Record<
  MailLocale,
  {
    subject: (orderCode: string) => string;
    heading: string;
    greeting: (name: string) => string;
    lead: (ticketCode: string) => string;
    refundWithAdj: (amount: string, adj: string) => string;
    refundNoAdj: (amount: string) => string;
    cta: string;
  }
> = {
  en: {
    subject: (c) => `Your ticket was sold on resale (${c})`,
    heading: 'Ticket sold on resale',
    greeting: (n) => `Hello ${n},`,
    lead: (t) => `Your ticket ${t} was sold on Royal Racing Resale.`,
    refundWithAdj: (a, adj) =>
      `A refund of ${a} has been queued to your original payment method (${adj}). Your old QR code is now invalid.`,
    refundNoAdj: (a) =>
      `A refund of ${a} has been queued to your original payment method. Your old QR code is now invalid.`,
    cta: 'View order details',
  },
  ja: {
    subject: (c) => `【Royal Racing】リセール成立のご案内（${c}）`,
    heading: 'リセール成立のご案内',
    greeting: (n) => `${n} 様`,
    lead: (t) => `出品中のチケット（${t}）のリセールが成立しました。`,
    refundWithAdj: (a, adj) =>
      `${a} を元のお支払い方法へ返金手配しました（${adj}）。旧QRコードは無効になります。`,
    refundNoAdj: (a) =>
      `${a} を元のお支払い方法へ返金手配しました。旧QRコードは無効になります。`,
    cta: '注文詳細を確認する',
  },
  vi: {
    subject: (c) => `Vé của bạn đã bán trên Chợ vé (${c})`,
    heading: 'Vé đã được bán trên Chợ vé',
    greeting: (n) => `Xin chào ${n},`,
    lead: (t) => `Vé ${t} của bạn đã được bán trên Chợ vé Royal Racing.`,
    refundWithAdj: (a, adj) =>
      `Khoản hoàn ${a} đã được xếp lịch về phương thức thanh toán gốc (${adj}). Mã QR cũ đã vô hiệu.`,
    refundNoAdj: (a) =>
      `Khoản hoàn ${a} đã được xếp lịch về phương thức thanh toán gốc. Mã QR cũ đã vô hiệu.`,
    cta: 'Xem chi tiết đơn hàng',
  },
};

export function resaleSoldMail(locale: MailLocale, data: ResaleSoldMailData): MailContent {
  const c = COPY[locale];
  const orderCode = stripHeaderBreaks(data.orderCode);
  const ticketCode = stripHeaderBreaks(data.ticketCode);
  const name = stripHeaderBreaks(data.name);
  const amount = stripHeaderBreaks(data.amountFormatted);
  const adj = data.adjustmentNumber ? stripHeaderBreaks(data.adjustmentNumber) : null;
  const refundLine = adj ? c.refundWithAdj(amount, adj) : c.refundNoAdj(amount);
  const footer = DEMO_FOOTER[locale];
  const subject = `${data.isDemo ? '[DEMO] ' : ''}${c.subject(orderCode)}`;
  const text = [c.greeting(name), '', c.lead(ticketCode), refundLine, '', `${c.cta}: ${data.orderUrl}`, '', footer].join('\n');
  const html = [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    '<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>',
    `<h1 style="font-size:20px;margin:0 0 16px;">${escapeHtml(c.heading)}</h1>`,
    `<p style="margin:0 0 12px;">${escapeHtml(c.greeting(name))}</p>`,
    `<p style="margin:0 0 12px;">${escapeHtml(c.lead(ticketCode))}</p>`,
    `<p style="margin:0 0 20px;">${escapeHtml(refundLine)}</p>`,
    `<p style="margin:0;"><a href="${escapeHtml(data.orderUrl)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(c.cta)}</a></p>`,
    `<p style="margin:16px 0 0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(footer)}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
  return { subject, text, html };
}
