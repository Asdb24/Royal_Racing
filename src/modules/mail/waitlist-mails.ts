import { escapeHtml, type MailContent, type MailLocale } from './templates';

export interface WaitlistOfferMailData {
  name: string;
  venue: string;
  date: string;
  stand: string;
  quantity: number;
  priceFormatted: string;
  minutes: number;
  expiresAt: string;
  includesWheelchairSeats: boolean;
  claimUrl: string;
}

export interface WaitlistSkippedMailData {
  name: string;
  venue: string;
  date: string;
  stand: string;
  quantity: number;
  limit: number;
  waitlistUrl: string;
}

export interface WaitlistCancelledMailData {
  name: string;
  venue: string;
  date: string;
  stand: string;
  raceDayUrl: string;
}

function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim();
}

const DEMO_FOOTER: Record<MailLocale, string> = {
  en: 'DEMO: Portfolio project. No real tickets or payments.',
  ja: 'DEMO: ポートフォリオ用デモサイトです。実際の販売・決済ではありません。',
  vi: 'DEMO: Bản demo portfolio. Không bán vé hoặc thu tiền thật.',
};

function wrapMail(
  locale: MailLocale,
  lines: readonly string[],
  cta: { label: string; url: string },
): string {
  const paragraphs = lines.map(
    (line) => `<p style="margin:0 0 12px;">${escapeHtml(line)}</p>`,
  );
  return [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    '<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>',
    ...paragraphs,
    `<p style="margin:0 0 16px;"><a href="${escapeHtml(cta.url)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(cta.label)}</a></p>`,
    `<p style="margin:16px 0 0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(DEMO_FOOTER[locale])}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
}

export function waitlistOfferMail(locale: MailLocale, data: WaitlistOfferMailData): MailContent {
  const name = stripHeaderBreaks(data.name);
  const venue = stripHeaderBreaks(data.venue);
  const date = stripHeaderBreaks(data.date);
  const copy = {
    en: {
      subject: `Seats ready: ${data.minutes} min to claim (${venue})`,
      greeting: `Hello ${name},`,
      body: `${data.quantity} seat(s) in ${data.stand} for ${date} are held for you at ${data.priceFormatted} each until ${data.expiresAt}. Claim and pay before the timer ends.`,
      wheelchairNote: 'Note: this hold includes accessible wheelchair seating (paired companion seat if needed).',
      cta: 'Claim and pay',
    },
    ja: {
      subject: `【Royal Racing】キャンセル待ちのお席が確保されました（${venue}）`,
      greeting: `${name} 様`,
      body: `${date}・${venue}の${data.stand}（${data.quantity}枚、1枚${data.priceFormatted}）を確保いたしました。${data.expiresAt}までに購入手続きをお願いいたします。`,
      wheelchairNote: '※この確保には車椅子席が含まれます（介助者席が必要な場合は隣接で確保しています）。',
      cta: '購入手続きへ進む',
    },
    vi: {
      subject: `Đã có ghế trống: giữ trong ${data.minutes} phút (${venue})`,
      greeting: `Xin chào ${name},`,
      body: `Chúng tôi đang giữ ${data.quantity} ghế khu ${data.stand} ngày ${date} với giá ${data.priceFormatted}/vé đến ${data.expiresAt}. Hãy nhận vé và thanh toán trước khi hết hạn.`,
      wheelchairNote: 'Lưu ý: lượt giữ này có bao gồm ghế xe lăn (ghép kèm ghế đi cùng liền kề nếu cần).',
      cta: 'Nhận vé và thanh toán',
    },
  }[locale];

  const lines = data.includesWheelchairSeats
    ? [copy.greeting, copy.body, copy.wheelchairNote]
    : [copy.greeting, copy.body];
  return {
    subject: copy.subject,
    text: [...lines, `${copy.cta}: ${data.claimUrl}`, '', DEMO_FOOTER[locale]].join('\n'),
    html: wrapMail(locale, lines, { label: copy.cta, url: data.claimUrl }),
  };
}

export function waitlistSkippedMail(locale: MailLocale, data: WaitlistSkippedMailData): MailContent {
  const name = stripHeaderBreaks(data.name);
  const venue = stripHeaderBreaks(data.venue);
  const date = stripHeaderBreaks(data.date);
  const copy = {
    en: {
      subject: `Waitlist turn skipped (${venue})`,
      greeting: `Hello ${name},`,
      body: `Your turn for ${data.quantity} seat(s) in ${data.stand} (${date}) was skipped because holding them would exceed the ${data.limit}-ticket daily limit.`,
      cta: 'View waitlist',
    },
    ja: {
      subject: `【Royal Racing】キャンセル待ちのご案内見送りについて（${venue}）`,
      greeting: `${name} 様`,
      body: `${date}・${venue}の${data.stand}（${data.quantity}枚）のご案内順が回りましたが、1日の上限枚数（${data.limit}枚）を超えるため見送らせていただきました。`,
      cta: 'キャンセル待ち一覧を見る',
    },
    vi: {
      subject: `Bỏ qua lượt danh sách chờ (${venue})`,
      greeting: `Xin chào ${name},`,
      body: `Lượt chờ ${data.quantity} ghế khu ${data.stand} ngày ${date} đã bị bỏ qua vì vượt giới hạn ${data.limit} vé mỗi ngày.`,
      cta: 'Xem danh sách chờ',
    },
  }[locale];

  return {
    subject: copy.subject,
    text: [copy.greeting, '', copy.body, `${copy.cta}: ${data.waitlistUrl}`, '', DEMO_FOOTER[locale]].join('\n'),
    html: wrapMail(locale, [copy.greeting, copy.body], { label: copy.cta, url: data.waitlistUrl }),
  };
}

export function waitlistCancelledMail(locale: MailLocale, data: WaitlistCancelledMailData): MailContent {
  const name = stripHeaderBreaks(data.name);
  const venue = stripHeaderBreaks(data.venue);
  const date = stripHeaderBreaks(data.date);
  const copy = {
    en: {
      subject: `Waitlist closed (${venue})`,
      greeting: `Hello ${name},`,
      body: `The waitlist for ${data.stand} (${date}) has closed because sales ended or the race day was cancelled.`,
      cta: 'View race day',
    },
    ja: {
      subject: `【Royal Racing】キャンセル待ち終了のご案内（${venue}）`,
      greeting: `${name} 様`,
      body: `販売終了または開催中止に伴い、${date}・${venue}の${data.stand}のキャンセル待ちは終了いたしました。`,
      cta: '開催日を確認する',
    },
    vi: {
      subject: `Danh sách chờ đã đóng (${venue})`,
      greeting: `Xin chào ${name},`,
      body: `Danh sách chờ khu ${data.stand} ngày ${date} đã đóng do kết thúc mở bán hoặc ngày đua bị huỷ.`,
      cta: 'Xem ngày đua',
    },
  }[locale];

  return {
    subject: copy.subject,
    text: [copy.greeting, '', copy.body, `${copy.cta}: ${data.raceDayUrl}`, '', DEMO_FOOTER[locale]].join('\n'),
    html: wrapMail(locale, [copy.greeting, copy.body], { label: copy.cta, url: data.raceDayUrl }),
  };
}
