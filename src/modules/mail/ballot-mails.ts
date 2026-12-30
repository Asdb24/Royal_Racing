import { escapeHtml, type MailContent, type MailLocale } from './templates';

export interface BallotWonMailData {
  name: string;
  venue: string;
  date: string;
  stand: string;
  quantity: number;
  claimEnds: string;
  chooseSeatsUrl: string;
}

export interface BallotLostMailData {
  name: string;
  venue: string;
  date: string;
  stand: string;
  quantity: number;
  reason: 'capacity' | 'sales_closed';
  generalSaleAt: string;
  proofUrl: string;
}

export interface BallotExpiredMailData {
  name: string;
  venue: string;
  stand: string;
  quantity: number;
  hours: number;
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
  lines: string[],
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

export function ballotWonMail(locale: MailLocale, data: BallotWonMailData): MailContent {
  const name = stripHeaderBreaks(data.name);
  const venue = stripHeaderBreaks(data.venue);
  const date = stripHeaderBreaks(data.date);
  const copy = {
    en: {
      subject: `You won the ballot for ${venue} (${date})`,
      greeting: `Hello ${name},`,
      body: `Your ballot entry for ${data.quantity} ticket(s) in ${data.stand} was selected. Choose your seats and complete payment by ${data.claimEnds}. Unclaimed seats, if any, may be offered to the waiting list or opened for general sale after the window closes if the race day is still on sale.`,
      cta: 'Choose seats',
    },
    ja: {
      subject: `【Royal Racing】抽選当選のご案内（${venue}・${date}）`,
      greeting: `${name} 様`,
      body: `${data.stand}・${data.quantity}枚の抽選に当選されました。${data.claimEnds}までに座席を選択のうえ、ご購入手続きを完了してください。期限を過ぎますと当選権は失効し、未購入のお席がある場合は、開催日が販売中であればキャンセル待ちのご案内または一般販売に回ることがあります。`,
      cta: '座席を選択する',
    },
    vi: {
      subject: `Bạn đã trúng thăm ngày đua ${venue} (${date})`,
      greeting: `Xin chào ${name},`,
      body: `Phiếu rút thăm ${data.quantity} vé tại khán đài ${data.stand} của bạn đã trúng. Vui lòng chọn ghế và thanh toán trước ${data.claimEnds}. Sau thời hạn này, ghế chưa mua (nếu có) có thể được chuyển cho danh sách chờ hoặc mở bán thường nếu ngày đua vẫn còn mở bán.`,
      cta: 'Chọn ghế ngay',
    },
  }[locale];

  return {
    subject: copy.subject,
    text: [copy.greeting, '', copy.body, `${copy.cta}: ${data.chooseSeatsUrl}`, '', DEMO_FOOTER[locale]].join('\n'),
    html: wrapMail(locale, [copy.greeting, copy.body], { label: copy.cta, url: data.chooseSeatsUrl }),
  };
}

export function ballotLostMail(locale: MailLocale, data: BallotLostMailData): MailContent {
  const name = stripHeaderBreaks(data.name);
  const venue = stripHeaderBreaks(data.venue);
  const date = stripHeaderBreaks(data.date);
  const isClosed = data.reason === 'sales_closed';
  const copy = {
    en: {
      subject: `Ballot result for ${venue} (${date})`,
      greeting: `Hello ${name},`,
      body: isClosed
        ? `The draw completed after ticket sales closed for ${venue} (${date}), so no purchase window opened. You can still verify the published draw proof.`
        : `Your entry for ${data.quantity} ticket(s) in ${data.stand} was not selected in this draw. You can verify the draw proof publicly. Unclaimed seats, if any, may be offered to the waiting list or opened for general sale after ${data.generalSaleAt} if the race day is still on sale.`,
      cta: 'Verify draw proof',
    },
    ja: {
      subject: `【Royal Racing】抽選結果のご案内（${venue}・${date}）`,
      greeting: `${name} 様`,
      body: isClosed
        ? '販売終了時刻を過ぎてからの抽選となったため、購入期間は開始されませんでした。抽選結果の検証データは引き続きご覧いただけます。'
        : `お申し込みいただいた${data.stand}・${data.quantity}枚は、誠に残念ながら落選となりました。抽選結果は検証ページでご確認いただけます。未購入の残席がある場合は、${data.generalSaleAt}以降に開催日が販売中であればキャンセル待ちのご案内または一般販売に回ることがあります。`,
      cta: '検証ページを見る',
    },
    vi: {
      subject: `Kết quả rút thăm ngày đua ${venue} (${date})`,
      greeting: `Xin chào ${name},`,
      body: isClosed
        ? `Đợt rút thăm được quay sau khi ngày đua ${venue} (${date}) đã đóng bán nên không mở cửa sổ mua vé. Bạn vẫn xem được bằng chứng quay số công khai.`
        : `Phiếu ${data.quantity} vé tại khán đài ${data.stand} chưa trúng trong đợt rút thăm này. Bạn có thể kiểm chứng công khai kết quả quay. Ghế chưa mua (nếu có) có thể được chuyển cho danh sách chờ hoặc mở bán thường sau ${data.generalSaleAt} nếu ngày đua vẫn còn mở bán.`,
      cta: 'Xem bằng chứng quay',
    },
  }[locale];

  return {
    subject: copy.subject,
    text: [copy.greeting, '', copy.body, `${copy.cta}: ${data.proofUrl}`, '', DEMO_FOOTER[locale]].join('\n'),
    html: wrapMail(locale, [copy.greeting, copy.body], { label: copy.cta, url: data.proofUrl }),
  };
}

export function ballotExpiredMail(locale: MailLocale, data: BallotExpiredMailData): MailContent {
  const name = stripHeaderBreaks(data.name);
  const venue = stripHeaderBreaks(data.venue);
  const copy = {
    en: {
      subject: `Your ballot claim window expired (${venue})`,
      greeting: `Hello ${name},`,
      body: `The ${data.hours}-hour purchase window for your ${data.stand} ballot entry (${data.quantity} ticket(s)) has ended without a completed payment. Unclaimed seats, if any, may be offered to the waiting list or opened for general sale if the race day is still on sale.`,
      cta: 'View race day',
    },
    ja: {
      subject: `【Royal Racing】当選購入期限切れのご案内（${venue}）`,
      greeting: `${name} 様`,
      body: `${data.stand}・${data.quantity}枚の当選購入期限（${data.hours}時間）が終了しました。未購入のお席がある場合は、開催日が販売中であればキャンセル待ちのご案内または一般販売に回ることがあります。`,
      cta: '開催日を確認する',
    },
    vi: {
      subject: `Đã hết hạn chọn ghế trúng thăm (${venue})`,
      greeting: `Xin chào ${name},`,
      body: `Cửa sổ ${data.hours} giờ cho phiếu trúng ${data.quantity} vé tại ${data.stand} đã hết hạn mà chưa thanh toán. Ghế chưa mua (nếu có) có thể được chuyển cho danh sách chờ hoặc mở bán thường nếu ngày đua vẫn còn mở bán.`,
      cta: 'Xem ngày đua',
    },
  }[locale];

  return {
    subject: copy.subject,
    text: [copy.greeting, '', copy.body, `${copy.cta}: ${data.raceDayUrl}`, '', DEMO_FOOTER[locale]].join('\n'),
    html: wrapMail(locale, [copy.greeting, copy.body], { label: copy.cta, url: data.raceDayUrl }),
  };
}
