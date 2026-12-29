import type {
  InvoiceKind,
  InvoiceLine,
  InvoicePayment,
  InvoiceSnapshot,
  Locale,
} from '../snapshot';
import { formatHoursLabel, formatRaceDate, formatTaxRatePercent } from './format';
import { INVOICE_LABELS } from './labels';

export function formatDocumentTitle(
  kind: InvoiceKind,
  number: string,
  locale: Locale,
): string {
  const labels = INVOICE_LABELS[locale];
  const heading = kind === 'adjustment' ? labels.adjustmentTitle : labels.invoiceTitle;
  return `Royal Racing ${heading} ${number}`;
}

export function formatTaxLabel(rateBps: number, locale: Locale): string {
  return INVOICE_LABELS[locale].taxLabelTemplate.replace(
    '{rate}',
    formatTaxRatePercent(rateBps),
  );
}

export function formatPaymentMethod(payment: InvoicePayment, locale: Locale): string {
  const brand = payment.cardBrand?.trim() || null;
  const last4 = payment.cardLast4 ?? null;
  const labels = INVOICE_LABELS[locale];
  if (brand && last4) {
    if (locale === 'ja') return `${brand}（${labels.cardLast4Prefix} ${last4}）`;
    return `${brand} ${labels.cardLast4Prefix} ${last4}`;
  }
  if (brand) {
    return locale === 'ja'
      ? `${payment.methodLabel.ja}（${brand}）`
      : `${payment.methodLabel[locale]} (${brand})`;
  }
  if (last4) {
    if (locale === 'ja') return `${payment.methodLabel.ja}（${labels.cardLast4Prefix} ${last4}）`;
    return `${payment.methodLabel[locale]}, ${labels.cardLast4Prefix} ${last4}`;
  }
  return payment.methodLabel[locale];
}

export function formatPaymentStatus(
  status: InvoiceSnapshot['payment']['status'],
  locale: Locale,
): string {
  const labels = INVOICE_LABELS[locale];
  if (status === 'paid') return labels.statusPaid;
  if (status === 'partially_refunded') return labels.statusPartiallyRefunded;
  return labels.statusRefunded;
}

export function formatRefundPolicySummary(
  policy: InvoiceSnapshot['refundPolicy'],
  locale: Locale,
): string[] {
  const full = formatHoursLabel(policy.fullBeforeHours, locale);
  const partial = formatHoursLabel(policy.partialBeforeHours, locale);
  const pct = formatTaxRatePercent(policy.partialBps);
  if (locale === 'ja') {
    return [
      `第1競走の発走${full}より前のキャンセルは全額返金、${full}から${partial}前までは${pct}%返金、${partial}未満は返金対象外です。`,
      '主催者都合で開催中止となった場合は全額返金します。',
    ];
  }
  if (locale === 'vi') {
    return [
      `Huỷ trước giờ xuất phát chặng đầu trên ${full}: hoàn 100%. Từ ${full} đến ${partial} trước giờ đua: hoàn ${pct}%. Dưới ${partial}: không hoàn tiền. Nếu ban tổ chức huỷ ngày đua: hoàn 100%.`,
    ];
  }
  return [
    `Cancel more than ${full} before the first race: full refund. From ${full} to ${partial} before: ${pct}%. Less than ${partial}: no refund. If the organiser cancels the race day: full refund.`,
  ];
}

export function formatLineTitle(line: InvoiceLine, locale: Locale): string {
  if (line.kind === 'add_on') {
    return line.name[locale];
  }
  return line.raceName[locale];
}

export function formatLineSubtitle(line: InvoiceLine, locale: Locale): string {
  const dateText = formatRaceDate(line.raceDate, locale);
  const venue = line.venueName[locale];
  if (line.kind === 'add_on') {
    return locale === 'ja' ? `${dateText} ${venue}` : `${dateText} · ${venue}`;
  }
  const stand = line.standName[locale];
  const labels = INVOICE_LABELS[locale];
  if (line.seatLabels.length === 0) {
    return locale === 'ja'
      ? `${dateText} ${venue}・${stand} ${labels.generalAdmission}`
      : `${dateText} · ${venue} · ${stand}, ${labels.generalAdmission}`;
  }
  const seatJoin = locale === 'ja' ? '、' : ', ';
  const seats = line.seatLabels.join(seatJoin);
  const seatWord =
    locale === 'en' && line.seatLabels.length === 1 ? 'seat' : labels.seatsPrefix;
  return locale === 'ja'
    ? `${dateText} ${venue}・${stand} ${seatWord} ${seats}`
    : `${dateText} · ${venue} · ${stand}, ${seatWord} ${seats}`;
}
