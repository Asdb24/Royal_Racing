import { escapeHtml, type MailContent, type MailLocale } from './templates';
import { acceptedCopy, cancelledCopy, DEMO_FOOTER, returnedCopy } from './transfer-mail-strings';

export interface TransferMailContext {
  event: string;
  date: string;
  seat: string;
}

export interface TransferInviteMailData extends TransferMailContext {
  fromName: string;
  expires: string;
  link: string;
}

export interface TransferCancelledMailData extends TransferMailContext {
  reason: 'declined' | 'expired' | 'admin' | 'race_day_cancelled';
  recipient: 'sender' | 'holder' | 'pending_recipient';
}

function clean(value: string): string {
  return value.replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim();
}

function wrapHtml(locale: MailLocale, paragraphs: string[]): string {
  return [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    '<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>',
    ...paragraphs,
    `<p style="margin:16px 0 0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(DEMO_FOOTER[locale])}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
}

function buildPlainMail(
  locale: MailLocale,
  subject: string,
  lines: string[],
  cta?: { label: string; url: string },
): MailContent {
  const textLines = cta
    ? [...lines, `${cta.label}: ${cta.url}`, '', DEMO_FOOTER[locale]]
    : [...lines, '', DEMO_FOOTER[locale]];
  const htmlLines = lines.map((line) => `<p style="margin:0 0 12px;">${escapeHtml(line)}</p>`);
  if (cta) {
    htmlLines.push(
      `<p style="margin:0;"><a href="${escapeHtml(cta.url)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(cta.label)}</a></p>`,
    );
  }
  return { subject: clean(subject), text: textLines.join('\n'), html: wrapHtml(locale, htmlLines) };
}

export function transferInviteMail(locale: MailLocale, data: TransferInviteMailData): MailContent {
  const from = clean(data.fromName);
  const event = clean(data.event);
  const date = clean(data.date);
  const seat = clean(data.seat);
  const expires = clean(data.expires);
  const copy = {
    en: {
      subject: 'You received a Royal Racing ticket',
      lines: [
        `${from} invited you to accept a ticket for ${event} (${date}, ${seat}).`,
        `Accept before ${expires} using the button below.`,
        'If you did not expect this, you can ignore this email or decline on the page.',
      ],
      cta: 'Review invitation',
    },
    ja: {
      subject: '【Royal Racing】チケット譲渡のご案内',
      lines: [
        `${from}様より、${event}（${date}・${seat}）のチケットが届いています。`,
        `${expires}までに下記ボタンより内容をご確認のうえお受け取りください。`,
        'お心当たりがない場合は破棄またはページ上から辞退してください。',
      ],
      cta: '招待を確認する',
    },
    vi: {
      subject: 'Bạn nhận được lời mời chuyển vé Royal Racing',
      lines: [
        `${from} muốn chuyển cho bạn vé ${event} (${date}, ${seat}).`,
        `Vui lòng xác nhận trước ${expires} bằng nút bên dưới.`,
        'Nếu không mong đợi lời mời này, bạn có thể bỏ qua hoặc từ chối trên trang.',
      ],
      cta: 'Xem lời mời',
    },
  }[locale];
  return buildPlainMail(locale, copy.subject, copy.lines, { label: copy.cta, url: data.link });
}

export function transferAcceptedMail(
  locale: MailLocale,
  recipient: 'sender' | 'recipient',
  data: TransferMailContext & { ticketsUrl: string },
): MailContent {
  const copy = acceptedCopy(locale, recipient, clean(data.event), clean(data.date), clean(data.seat));
  return buildPlainMail(locale, copy.subject, copy.lines, copy.cta ? { label: copy.cta, url: data.ticketsUrl } : undefined);
}

export function transferRecalledMail(locale: MailLocale, data: TransferMailContext): MailContent {
  const event = clean(data.event);
  const date = clean(data.date);
  const seat = clean(data.seat);
  const copy = {
    en: {
      subject: 'Transfer invite cancelled',
      lines: [`The sender recalled the ticket invitation for ${event} (${date}, ${seat}).`, 'This link is no longer valid.'],
    },
    ja: {
      subject: '【Royal Racing】チケット譲渡取り消しのお知らせ',
      lines: [`${event}（${date}・${seat}）のチケット譲渡は送り主により取り消されました。`, 'ご案内リンクは無効となっています。'],
    },
    vi: {
      subject: 'Lời mời chuyển vé đã bị rút lại',
      lines: [`Người gửi đã thu hồi lời mời vé ${event} (${date}, ${seat}).`, 'Liên kết trước đó không còn hiệu lực.'],
    },
  }[locale];
  return buildPlainMail(locale, copy.subject, copy.lines);
}

export function transferReturnedMail(
  locale: MailLocale,
  recipient: 'sender' | 'recipient',
  data: TransferMailContext & { ticketsUrl: string },
): MailContent {
  const copy = returnedCopy(locale, recipient, clean(data.event), clean(data.date), clean(data.seat));
  return buildPlainMail(locale, copy.subject, copy.lines, copy.cta ? { label: copy.cta, url: data.ticketsUrl } : undefined);
}

export function transferCancelledMail(
  locale: MailLocale,
  data: TransferCancelledMailData,
): MailContent {
  const key = data.recipient === 'sender' ? data.reason : data.recipient;
  const copy = cancelledCopy(locale, key, clean(data.event), clean(data.date), clean(data.seat));
  return buildPlainMail(locale, copy.subject, copy.lines);
}
