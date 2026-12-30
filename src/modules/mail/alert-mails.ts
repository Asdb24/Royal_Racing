import type { RaceAlertEvent } from '@/modules/alerts';
import type { Locale } from '@/modules/invoicing';
import { escapeHtml, stripHeaderBreaks, type MailContent } from './templates';

export interface RaceAlertMailInput {
  event: RaceAlertEvent;
  name: string;
  venue: string;
  raceName: string;
  date: string;
  oldTime?: string;
  newTime?: string;
  raceDayUrl: string;
  unsubUrl: string;
}

const DEMO_FOOTER: Record<Locale, string> = {
  en: 'DEMO: Portfolio project. No real tickets or payments.',
  ja: 'DEMO: ポートフォリオ用デモサイトです。実際の販売・決済ではありません。',
  vi: 'DEMO: Bản demo portfolio. Không bán vé hoặc thu tiền thật.',
};

interface AlertCopy {
  subject: string;
  lead: string;
  detail: string;
  cta: string;
  unsubLead: string;
  unsubLinkLabel: string;
}

function unsubCopy(locale: Locale): Pick<AlertCopy, 'unsubLead' | 'unsubLinkLabel'> {
  if (locale === 'ja') {
    return { unsubLead: 'このお知らせの配信停止はこちら：', unsubLinkLabel: '配信を停止する' };
  }
  if (locale === 'vi') {
    return { unsubLead: 'Không muốn nhận thông báo này nữa?', unsubLinkLabel: 'Huỷ đăng ký' };
  }
  return { unsubLead: 'No longer want these alerts?', unsubLinkLabel: 'Unsubscribe' };
}

function buildOnSaleCopy(locale: Locale, input: RaceAlertMailInput): AlertCopy {
  const unsub = unsubCopy(locale);
  if (locale === 'ja') {
    return {
      subject: `【Royal Racing】発売開始のご案内：${input.venue}（${input.date}）`,
      lead: `${input.name} 様`,
      detail: `${input.venue}（${input.date}）の「${input.raceName}」のチケット発売が開始されました。お早めに座席をお選びください。`,
      cta: '開催日ページへ',
      ...unsub,
    };
  }
  if (locale === 'vi') {
    return {
      subject: `Đã mở bán vé: ${input.venue} (${input.date})`,
      lead: `Xin chào ${input.name},`,
      detail: `Vé cho ngày đua có ${input.raceName} tại ${input.venue} (${input.date}) đã mở bán. Chọn ghế ngay kẻo hết.`,
      cta: 'Xem ngày đua',
      ...unsub,
    };
  }
  return {
    subject: `Tickets now on sale: ${input.venue} (${input.date})`,
    lead: `Hello ${input.name},`,
    detail: `Tickets are now open for ${input.raceName} at ${input.venue} on ${input.date}. Choose your seats before they fill up.`,
    cta: 'View race day',
    ...unsub,
  };
}

function buildDateConfirmedCopy(locale: Locale, input: RaceAlertMailInput): AlertCopy {
  const unsub = unsubCopy(locale);
  if (locale === 'ja') {
    return {
      subject: `【Royal Racing】開催日確定のご案内：${input.raceName}（${input.date}）`,
      lead: `${input.name} 様`,
      detail: `${input.venue}の「${input.raceName}」の開催日が${input.date}に確定しました。`,
      cta: '開催日ページへ',
      ...unsub,
    };
  }
  if (locale === 'vi') {
    return {
      subject: `Đã chốt ngày đua: ${input.raceName} (${input.date})`,
      lead: `Xin chào ${input.name},`,
      detail: `Ngày tổ chức ${input.raceName} tại ${input.venue} đã được xác nhận là ${input.date}.`,
      cta: 'Xem ngày đua',
      ...unsub,
    };
  }
  return {
    subject: `Date confirmed: ${input.raceName} (${input.date})`,
    lead: `Hello ${input.name},`,
    detail: `The date for ${input.raceName} at ${input.venue} is now confirmed as ${input.date}.`,
    cta: 'View race day',
    ...unsub,
  };
}

function buildTimeChangedCopy(locale: Locale, input: RaceAlertMailInput): AlertCopy {
  const oldTime = input.oldTime ?? '';
  const newTime = input.newTime ?? '';
  const unsub = unsubCopy(locale);
  if (locale === 'ja') {
    return {
      subject: `【Royal Racing】発走時刻変更のご案内：${input.venue}（${input.date}）`,
      lead: `${input.name} 様`,
      detail: `${input.venue}（${input.date}）の第1競走発走時刻が${oldTime}から${newTime}に変更されました。ご来場の際はご注意ください。`,
      cta: '最新の時刻を確認する',
      ...unsub,
    };
  }
  if (locale === 'vi') {
    return {
      subject: `Đổi giờ đua đầu tiên: ${input.venue} (${input.date})`,
      lead: `Xin chào ${input.name},`,
      detail: `Giờ xuất phát lượt đua đầu tại ${input.venue} (${input.date}) đã đổi từ ${oldTime} sang ${newTime}.`,
      cta: 'Xem lịch mới',
      ...unsub,
    };
  }
  return {
    subject: `Start time updated: ${input.venue} (${input.date})`,
    lead: `Hello ${input.name},`,
    detail: `The first race time for ${input.venue} on ${input.date} changed from ${oldTime} to ${newTime}.`,
    cta: 'Check updated schedule',
    ...unsub,
  };
}

function buildCopy(locale: Locale, input: RaceAlertMailInput): AlertCopy {
  if (input.event === 'on_sale') return buildOnSaleCopy(locale, input);
  if (input.event === 'date_confirmed') return buildDateConfirmedCopy(locale, input);
  return buildTimeChangedCopy(locale, input);
}

export function raceAlertMail(locale: Locale, input: RaceAlertMailInput): MailContent {
  const copy = buildCopy(locale, input);
  const subject = stripHeaderBreaks(copy.subject);
  const footer = DEMO_FOOTER[locale];
  const unsubText = locale === 'ja'
    ? `${copy.unsubLead}${input.unsubUrl}`
    : `${copy.unsubLead} ${copy.unsubLinkLabel}: ${input.unsubUrl}`;
  const unsubHtml = `${escapeHtml(copy.unsubLead)}${locale === 'ja' ? '' : ' '}<a href="${escapeHtml(input.unsubUrl)}" style="color:#14553A;">${escapeHtml(copy.unsubLinkLabel)}</a>`;
  const text = `${copy.lead}\n\n${copy.detail}\n\n${copy.cta}: ${input.raceDayUrl}\n\n${unsubText}\n\n${footer}`;
  const html = [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    '<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>',
    `<p style="margin:0 0 12px;">${escapeHtml(copy.lead)}</p>`,
    `<p style="margin:0 0 16px;">${escapeHtml(copy.detail)}</p>`,
    `<p style="margin:0 0 16px;"><a href="${escapeHtml(input.raceDayUrl)}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(copy.cta)}</a></p>`,
    `<p style="margin:0 0 16px;font-size:13px;color:#3F5249;">${unsubHtml}</p>`,
    `<p style="margin:16px 0 0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(footer)}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
  return { subject, text, html };
}
