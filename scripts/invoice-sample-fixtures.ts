import type { Invoice, InvoiceLine } from '../src/modules/invoicing';
import {
  SAMPLE_ISSUED_AT,
  SAMPLE_POLICY,
  SAMPLE_SELLER,
  make26LineInvoice,
  makeLongCase,
  sampleSplitTax,
} from './invoice-sample-bulk';

function makeStandardEn(): Invoice {
  const lines: InvoiceLine[] = [
    {
      kind: 'ticket',
      raceName: { en: 'Kentucky Derby', ja: 'ケンタッキーダービー', vi: 'Kentucky Derby' },
      venueName: { en: 'Churchill Downs', ja: 'チャーチルダウンズ競馬場', vi: 'Trường đua Churchill Downs' },
      standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
      raceDate: '2027-05-01',
      seatLabels: ['E8', 'E9'],
      unitMinor: 14000,
      quantity: 2,
      totalMinor: 28000,
    },
    {
      kind: 'add_on',
      addOnKind: 'parking',
      name: { en: 'Preferred parking pass', ja: '優先駐車券', vi: 'Vé đỗ xe ưu tiên' },
      venueName: { en: 'Churchill Downs', ja: 'チャーチルダウンズ競馬場', vi: 'Trường đua Churchill Downs' },
      raceDate: '2027-05-01',
      unitMinor: 4500,
      quantity: 1,
      totalMinor: 4500,
    },
  ];
  const totalMinor = 32500;
  const tax = sampleSplitTax(totalMinor, 600);
  return {
    number: 'RR-2026-000124',
    kind: 'invoice',
    issuedAt: SAMPLE_ISSUED_AT,
    snapshot: {
      orderCode: 'RR-8F3K2Q',
      seller: SAMPLE_SELLER,
      buyer: { name: 'Alex Example', email: 'alex@example.com' },
      lines,
      totals: { ...tax, taxRateBps: 600, totalMinor, currency: 'USD' },
      payment: {
        gateway: 'stripe',
        methodLabel: { en: 'Card', ja: 'カード', vi: 'Thẻ' },
        cardBrand: 'Visa',
        cardLast4: '4242',
        transactionRef: 'pi_demo_7Hq2',
        paidAt: '2026-12-28T07:32:00.000Z',
        status: 'paid',
      },
      refundPolicy: SAMPLE_POLICY,
    },
  };
}

function makeStandardJaVi(number: string, cardBrand: string): Invoice {
  const lines: InvoiceLine[] = [
    {
      kind: 'ticket',
      raceName: { en: 'Tokyo Yushun', ja: '東京優駿', vi: 'Tokyo Yushun' },
      venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
      standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
      raceDate: '2027-05-30',
      seatLabels: ['C07', 'C08'],
      unitMinor: 8000,
      quantity: 2,
      totalMinor: 16000,
    },
    {
      kind: 'add_on',
      addOnKind: 'meal',
      name: { en: 'Trackside lunch box', ja: '特製観戦弁当', vi: 'Suất ăn trưa tại trường đua' },
      venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
      raceDate: '2027-05-30',
      unitMinor: 2500,
      quantity: 2,
      totalMinor: 5000,
    },
  ];
  const totalMinor = 21000;
  const tax = sampleSplitTax(totalMinor, 1000);
  return {
    number,
    kind: 'invoice',
    issuedAt: SAMPLE_ISSUED_AT,
    snapshot: {
      orderCode: 'RR-9J4M8R',
      seller: SAMPLE_SELLER,
      buyer: { name: 'Minh Anh Example', email: 'minhanh@example.com' },
      lines,
      totals: { ...tax, taxRateBps: 1000, totalMinor, currency: 'JPY' },
      payment: {
        gateway: 'simulator',
        methodLabel: { en: 'Test card', ja: 'テストカード', vi: 'Thẻ thử' },
        cardBrand,
        cardLast4: '4242',
        transactionRef: 'pi_demo_jp01',
        paidAt: '2026-12-28T07:32:00.000Z',
        status: 'paid',
      },
      refundPolicy: SAMPLE_POLICY,
    },
  };
}

function makeAdjustment(number: string, originalNumber: string): Invoice {
  const base = makeStandardJaVi(originalNumber, 'Visa');
  const firstLine = base.snapshot.lines[0]!;
  if (firstLine.kind !== 'ticket') {
    throw new Error('Expected ticket line for adjustment sample');
  }
  const totalMinor = -8000;
  const tax = sampleSplitTax(totalMinor, 1000);
  return {
    number,
    kind: 'adjustment',
    originalNumber,
    issuedAt: new Date('2026-12-29T09:15:00.000Z'),
    snapshot: {
      ...base.snapshot,
      originalInvoiceNumber: originalNumber,
      adjustmentReason: {
        en: 'Customer cancelled seat C07 between 7 days and 48 hours before the first race (50% refund).',
        ja: '第1競走の発走7日前から48時間前までのキャンセルのため、座席C07の半額を返金します。',
        vi: 'Khách hàng huỷ ghế C07 trong khoảng từ 7 ngày đến 48 giờ trước chặng đầu nên được hoàn 50%.',
      },
      lines: [
        {
          ...firstLine,
          seatLabels: ['C07'],
          unitMinor: -8000,
          quantity: 1,
          totalMinor: -8000,
        },
      ],
      totals: { ...tax, taxRateBps: 1000, totalMinor, currency: 'JPY' },
      payment: { ...base.snapshot.payment, status: 'partially_refunded' },
    },
  };
}

export interface InvoiceSampleEntry {
  file: string;
  locale: 'en' | 'ja' | 'vi';
  invoice: Invoice;
}

export const INVOICE_SAMPLES: InvoiceSampleEntry[] = [
  { file: '01-invoice-en.pdf', locale: 'en', invoice: makeStandardEn() },
  { file: '02-invoice-ja.pdf', locale: 'ja', invoice: makeStandardJaVi('RR-2026-000125', 'JCB') },
  { file: '03-invoice-vi.pdf', locale: 'vi', invoice: makeStandardJaVi('RR-2026-000126', 'Visa') },
  { file: '04-long-ja.pdf', locale: 'ja', invoice: makeLongCase('ja') },
  { file: '05-long-vi.pdf', locale: 'vi', invoice: makeLongCase('vi') },
  { file: '06-adjustment-en.pdf', locale: 'en', invoice: makeAdjustment('RR-2026-000127', 'RR-2026-000124') },
  { file: '07-adjustment-vi.pdf', locale: 'vi', invoice: makeAdjustment('RR-2026-000128', 'RR-2026-000126') },
  { file: '08-many-lines-26-en.pdf', locale: 'en', invoice: make26LineInvoice() },
];
