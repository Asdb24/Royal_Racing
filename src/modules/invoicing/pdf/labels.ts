import type { Locale } from '../snapshot';

export interface InvoiceLabels {
  tagline: string;
  invoiceTitle: string;
  adjustmentTitle: string;
  invoiceNumberPrefix: string;
  issuedLabel: string;
  originalInvoiceLabel: string;
  demoNotice: string;
  sellerHeading: string;
  buyerHeading: string;
  paymentHeading: string;
  orderLabel: string;
  transactionLabel: string;
  paidAtLabel: string;
  statusLabel: string;
  cardLast4Prefix: string;
  statusPaid: string;
  statusPartiallyRefunded: string;
  statusRefunded: string;
  colDescription: string;
  colUnitPrice: string;
  colQuantity: string;
  colAmount: string;
  subtotalLabel: string;
  taxLabelTemplate: string;
  totalLabel: string;
  adjustmentTotalLabel: string;
  paidTotalLabel: string;
  refundedTotalLabel: string;
  refundPolicyHeading: string;
  qrHeading: string;
  qrCaption: string;
  qrAlt: string;
  logoAlt: string;
  generalAdmission: string;
  seatsPrefix: string;
  taxIdLabel: string;
  reasonLabel: string;
  footerDisclaimer: string;
  pageLabel: string;
}

export const INVOICE_LABELS: Record<Locale, InvoiceLabels> = {
  en: {
    tagline: 'US & Japan Horse Racing Tickets',
    invoiceTitle: 'Invoice',
    adjustmentTitle: 'Adjustment Note',
    invoiceNumberPrefix: 'No.',
    issuedLabel: 'Issued',
    originalInvoiceLabel: 'Original invoice',
    demoNotice: 'DEMO, no tax value',
    sellerHeading: 'Seller',
    buyerHeading: 'Buyer',
    paymentHeading: 'Payment',
    orderLabel: 'Order',
    transactionLabel: 'Ref',
    paidAtLabel: 'Paid',
    statusLabel: 'Status',
    cardLast4Prefix: 'ending in',
    statusPaid: 'Paid',
    statusPartiallyRefunded: 'Partially refunded',
    statusRefunded: 'Refunded',
    colDescription: 'Description',
    colUnitPrice: 'Unit price',
    colQuantity: 'Quantity',
    colAmount: 'Amount',
    subtotalLabel: 'Subtotal (excl. tax)',
    taxLabelTemplate: 'Tax {rate}% (included)',
    totalLabel: 'Total',
    adjustmentTotalLabel: 'Adjustment total',
    paidTotalLabel: 'Amount paid',
    refundedTotalLabel: 'Amount refunded',
    refundPolicyHeading: 'Refund policy',
    qrHeading: 'Verify invoice',
    qrCaption: 'Scan the QR code or open the link below to check the current invoice status.',
    qrAlt: 'QR code to verify invoice status',
    logoAlt: 'Royal Racing logo',
    generalAdmission: 'General admission',
    seatsPrefix: 'seats',
    taxIdLabel: 'Tax ID',
    reasonLabel: 'Reason',
    footerDisclaimer: 'Portfolio demo. No real tickets sold. Prices and tax rates are illustrative.',
    pageLabel: 'Page',
  },
  ja: {
    tagline: 'アメリカ・日本 競馬観戦チケット',
    invoiceTitle: '請求書',
    adjustmentTitle: '調整票',
    invoiceNumberPrefix: '番号',
    issuedLabel: '発行日',
    originalInvoiceLabel: '元請求書',
    demoNotice: 'DEMO・税務上の効力はありません',
    sellerHeading: '発行者',
    buyerHeading: '購入者',
    paymentHeading: 'お支払い',
    orderLabel: '注文',
    transactionLabel: '取引ID',
    paidAtLabel: '決済日時',
    statusLabel: '状況',
    cardLast4Prefix: '下4桁',
    statusPaid: 'お支払い済み',
    statusPartiallyRefunded: '一部返金済み',
    statusRefunded: '返金済み',
    colDescription: '内容',
    colUnitPrice: '単価',
    colQuantity: '数量',
    colAmount: '金額',
    subtotalLabel: '税抜小計',
    taxLabelTemplate: '消費税等 {rate}%（内税）',
    totalLabel: '合計',
    adjustmentTotalLabel: '調整額合計',
    paidTotalLabel: 'お支払い額',
    refundedTotalLabel: '返金額',
    refundPolicyHeading: '返金規定',
    qrHeading: '請求書確認',
    qrCaption: 'QRコードを読み取るか、下のリンクから請求書の現在の状態を確認できます。',
    qrAlt: '請求書の状態を確認するQRコード',
    logoAlt: 'Royal Racingロゴ',
    generalAdmission: '立ち見エリア',
    seatsPrefix: '座席',
    taxIdLabel: '登録番号',
    reasonLabel: '理由',
    footerDisclaimer: 'ポートフォリオ用デモです。実際の販売ではなく、金額・税率は例示です。',
    pageLabel: 'ページ',
  },
  vi: {
    tagline: 'Vé xem đua ngựa Mỹ và Nhật Bản',
    invoiceTitle: 'Hoá đơn',
    adjustmentTitle: 'Phiếu điều chỉnh',
    invoiceNumberPrefix: 'Số',
    issuedLabel: 'Ngày lập',
    originalInvoiceLabel: 'Hoá đơn gốc',
    demoNotice: 'DEMO, không có giá trị thuế',
    sellerHeading: 'Bên bán',
    buyerHeading: 'Bên mua',
    paymentHeading: 'Thanh toán',
    orderLabel: 'Đơn',
    transactionLabel: 'Giao dịch',
    paidAtLabel: 'Đã trả',
    statusLabel: 'Trạng thái',
    cardLast4Prefix: 'đuôi',
    statusPaid: 'Đã thanh toán',
    statusPartiallyRefunded: 'Hoàn một phần',
    statusRefunded: 'Đã hoàn tiền',
    colDescription: 'Nội dung',
    colUnitPrice: 'Đơn giá',
    colQuantity: 'Số lượng',
    colAmount: 'Thành tiền',
    subtotalLabel: 'Tiền trước thuế',
    taxLabelTemplate: 'Thuế {rate}% (đã gồm)',
    totalLabel: 'Tổng cộng',
    adjustmentTotalLabel: 'Tổng điều chỉnh',
    paidTotalLabel: 'Đã thanh toán',
    refundedTotalLabel: 'Đã hoàn tiền',
    refundPolicyHeading: 'Chính sách hoàn vé',
    qrHeading: 'Kiểm tra hoá đơn',
    qrCaption: 'Quét mã QR hoặc mở liên kết bên dưới để kiểm tra trạng thái hiện tại của hoá đơn.',
    qrAlt: 'Mã QR kiểm tra trạng thái hoá đơn',
    logoAlt: 'Logo Royal Racing',
    generalAdmission: 'Vé đứng',
    seatsPrefix: 'ghế',
    taxIdLabel: 'Mã số thuế',
    reasonLabel: 'Lý do',
    footerDisclaimer: 'Bản demo portfolio. Không bán vé thật. Giá và thuế suất là số minh hoạ.',
    pageLabel: 'Trang',
  },
};

export const BCP47_LANG: Record<Locale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};

export {
  formatDocumentTitle,
  formatLineSubtitle,
  formatLineTitle,
  formatPaymentMethod,
  formatPaymentStatus,
  formatRefundPolicySummary,
  formatTaxLabel,
} from './label-format';
