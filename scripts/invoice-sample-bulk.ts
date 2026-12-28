import { splitTax, type Invoice, type InvoiceLine } from '../src/modules/invoicing';

export const SAMPLE_SELLER = {
  name: {
    en: 'Royal Racing (demo)',
    ja: 'Royal Racing（デモ）',
    vi: 'Royal Racing (demo)',
  },
  address: {
    en: '2-14-8 Demo-cho, Chiyoda-ku, Tokyo 100-0000, Japan',
    ja: '〒100-0000 東京都千代田区デモ町2-14-8',
    vi: '2-14-8 Demo-cho, Quận Chiyoda, Tokyo 100-0000, Nhật Bản',
  },
  supportEmail: 'support@example.com',
};

export const SAMPLE_POLICY = {
  fullBeforeHours: 168,
  partialBeforeHours: 48,
  partialBps: 5000,
};

export const SAMPLE_ISSUED_AT = new Date('2026-12-28T07:32:00.000Z');

export function sampleSplitTax(
  totalMinor: number,
  rateBps: number,
): { netMinor: number; taxMinor: number } {
  const split = splitTax(Math.abs(totalMinor), rateBps);
  return totalMinor < 0
    ? { netMinor: -split.netMinor, taxMinor: -split.taxMinor }
    : split;
}

function makeManyLines(ticketCount: number, addOnCount: number): InvoiceLine[] {
  const tickets: InvoiceLine[] = Array.from({ length: ticketCount }, (_, i) => ({
    kind: 'ticket',
    raceName: {
      en: `Championship Race Day ${i + 1}`,
      ja: `第${i + 1}回東京特別競走`,
      vi: `Ngày đua vô địch số ${i + 1}`,
    },
    venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
    standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
    raceDate: '2027-05-30',
    seatLabels: [`A${i + 1}`],
    unitMinor: 10000,
    quantity: 1,
    totalMinor: 10000,
  }));
  const addOns: InvoiceLine[] = Array.from({ length: addOnCount }, (_, i) => ({
    kind: 'add_on',
    addOnKind: (['parking', 'meal', 'shuttle'] as const)[i % 3]!,
    name: {
      en: `Hospitality Package ${i + 1}`,
      ja: `付帯サービス ${i + 1}`,
      vi: `Dịch vụ kèm ${i + 1}`,
    },
    venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
    raceDate: '2027-05-30',
    unitMinor: 2000,
    quantity: 1,
    totalMinor: 2000,
  }));
  return [...tickets, ...addOns];
}

export function makeLongCase(locale: 'ja' | 'vi'): Invoice {
  const lines = makeManyLines(6, 3);
  const totalMinor = lines.reduce((sum, l) => sum + l.totalMinor, 0);
  const tax = sampleSplitTax(totalMinor, 1000);
  return {
    number: locale === 'ja' ? 'RR-2026-000201' : 'RR-2026-000202',
    kind: 'invoice',
    issuedAt: SAMPLE_ISSUED_AT,
    snapshot: {
      orderCode: 'RR-LONG09',
      seller: {
        name: SAMPLE_SELLER.name,
        address: {
          en: '2-14-8 Demo-cho, Chiyoda-ku, Tokyo 100-0000, Japan (8F Demo Building, Support Desk)',
          ja: '〒100-0000 東京都千代田区デモ町2-14-8 ロイヤルデモビル8階 サポートデスク',
          vi: '2-14-8 Demo-cho, Quận Chiyoda, Tokyo 100-0000, Nhật Bản (Tầng 8, Toà nhà Demo)',
        },
        supportEmail: SAMPLE_SELLER.supportEmail,
      },
      buyer: {
        name: 'Pat Example',
        email: 'pat@example.com',
        billing: {
          companyName:
            locale === 'ja'
              ? '株式会社架空レーシングテストエンタープライズ'
              : 'Công ty TNHH Thử nghiệm Đua ngựa Mẫu Việt Nam',
          address:
            locale === 'ja'
              ? '東京都千代田区架空1-2-3-4 ロイヤルデモタワー20階 経理部請求書受取窓口'
              : 'Tầng 20, Toà nhà Demo, 456 Đại lộ Mẫu, Phường Bến Thành, Quận 1, TP. Hồ Chí Minh',
          taxId: locale === 'ja' ? 'T1234567890123' : '0312345678-001',
        },
      },
      lines,
      totals: { ...tax, taxRateBps: 1000, totalMinor, currency: 'JPY' },
      payment: {
        gateway: 'simulator',
        methodLabel: { en: 'Test card', ja: 'テストカード', vi: 'Thẻ thử' },
        cardBrand: 'Visa',
        cardLast4: '4242',
        transactionRef: 'pi_demo_long09',
        paidAt: '2026-12-28T07:32:00.000Z',
        status: 'paid',
      },
      refundPolicy: SAMPLE_POLICY,
    },
  };
}

export function make26LineInvoice(): Invoice {
  const lines = makeManyLines(20, 6);
  const totalMinor = lines.reduce((sum, l) => sum + l.totalMinor, 0);
  const tax = sampleSplitTax(totalMinor, 600);
  return {
    number: 'RR-2026-000260',
    kind: 'invoice',
    issuedAt: SAMPLE_ISSUED_AT,
    snapshot: {
      orderCode: 'RR-BULK26',
      seller: SAMPLE_SELLER,
      buyer: { name: 'Taylor Example', email: 'taylor@example.com' },
      lines,
      totals: { ...tax, taxRateBps: 600, totalMinor, currency: 'USD' },
      payment: {
        gateway: 'stripe',
        methodLabel: { en: 'Card', ja: 'カード', vi: 'Thẻ' },
        cardBrand: 'Mastercard',
        cardLast4: '8888',
        transactionRef: 'pi_demo_bulk26',
        paidAt: '2026-12-28T07:32:00.000Z',
        status: 'paid',
      },
      refundPolicy: SAMPLE_POLICY,
    },
  };
}
