import { z } from 'zod';
import {
  isValidIsoDate,
  validateInvoiceKind,
  validateSnapshotMath,
} from './snapshot-validation';

export const LOCALES = ['en', 'ja', 'vi'] as const;
export type Locale = (typeof LOCALES)[number];
export type Currency = 'USD' | 'JPY';
export type InvoiceKind = 'invoice' | 'adjustment';

export const INVOICE_NUMBER_PATTERN = /^RR-\d{4}-\d{6}$/;
const CARD_LAST4_PATTERN = /^\d{4}$/;

const safeIntSchema = z.number().int().refine(Number.isSafeInteger, {
  message: 'Expected a safe integer',
});

export const localeSchema = z.enum(LOCALES);
export const currencySchema = z.enum(['USD', 'JPY']);
export const invoiceKindSchema = z.enum(['invoice', 'adjustment']);
export const invoiceNumberSchema = z.string().regex(INVOICE_NUMBER_PATTERN);

export const localizedTextSchema = z
  .object({
    en: z.string().min(1),
    ja: z.string().min(1),
    vi: z.string().min(1),
  })
  .strict();

export type LocalizedText = z.infer<typeof localizedTextSchema>;

const isoDateSchema = z.string().refine(isValidIsoDate, {
  message: 'Expected a valid calendar date (YYYY-MM-DD)',
});

const isoDateTimeSchema = z.iso.datetime({ offset: true }).refine(
  (value) => isValidIsoDate(value.slice(0, 10)),
  { message: 'Expected a valid calendar date in ISO datetime' },
);

export const invoiceSellerSchema = z
  .object({
    name: localizedTextSchema,
    address: localizedTextSchema,
    supportEmail: z.email(),
  })
  .strict();

export const invoiceBillingSchema = z
  .object({
    companyName: z.string().min(1).optional(),
    address: z.string().min(1).optional(),
    taxId: z.string().min(1).optional(),
  })
  .strict();

export const invoiceBuyerSchema = z
  .object({
    name: z.string().min(1),
    email: z.email(),
    billing: invoiceBillingSchema.optional(),
  })
  .strict();

const ticketLineSchema = z
  .object({
    kind: z.literal('ticket'),
    raceName: localizedTextSchema,
    venueName: localizedTextSchema,
    standName: localizedTextSchema,
    raceDate: isoDateSchema,
    seatLabels: z.array(z.string().min(1)),
    unitMinor: safeIntSchema,
    quantity: safeIntSchema.min(1),
    totalMinor: safeIntSchema,
  })
  .strict();

const addOnLineSchema = z
  .object({
    kind: z.literal('add_on'),
    addOnKind: z.enum(['parking', 'meal', 'shuttle']),
    name: localizedTextSchema,
    venueName: localizedTextSchema,
    raceDate: isoDateSchema,
    unitMinor: safeIntSchema,
    quantity: safeIntSchema.min(1),
    totalMinor: safeIntSchema,
  })
  .strict();

export const invoiceLineSchema = z.discriminatedUnion('kind', [
  ticketLineSchema,
  addOnLineSchema,
]);

export const invoiceTotalsSchema = z
  .object({
    netMinor: safeIntSchema,
    taxMinor: safeIntSchema,
    taxRateBps: z.number().int().min(0).max(100_000),
    totalMinor: safeIntSchema,
    currency: currencySchema,
  })
  .strict();

export const invoicePaymentSchema = z
  .object({
    gateway: z.enum(['stripe', 'simulator']),
    methodLabel: localizedTextSchema,
    cardBrand: z.string().min(1).nullable().optional(),
    cardLast4: z.string().regex(CARD_LAST4_PATTERN).nullable().optional(),
    transactionRef: z.string().min(1),
    paidAt: isoDateTimeSchema,
    status: z.enum(['paid', 'refunded', 'partially_refunded']),
  })
  .strict();

export const invoiceRefundPolicySchema = z
  .object({
    fullBeforeHours: z.number().finite().min(0),
    partialBeforeHours: z.number().finite().min(0),
    partialBps: z.number().int().min(0).max(10_000),
  })
  .strict()
  .refine((p) => p.fullBeforeHours >= p.partialBeforeHours, {
    message: 'fullBeforeHours must be >= partialBeforeHours',
  });

export const invoiceSnapshotSchema = z
  .object({
    orderCode: z.string().min(1),
    seller: invoiceSellerSchema,
    buyer: invoiceBuyerSchema,
    lines: z.array(invoiceLineSchema).min(1),
    totals: invoiceTotalsSchema,
    payment: invoicePaymentSchema,
    refundPolicy: invoiceRefundPolicySchema,
    originalInvoiceNumber: invoiceNumberSchema.optional(),
    adjustmentReason: localizedTextSchema.optional(),
  })
  .strict()
  .superRefine(validateSnapshotMath);

export const invoiceSchema = z
  .object({
    number: invoiceNumberSchema,
    kind: invoiceKindSchema,
    originalNumber: invoiceNumberSchema.nullable().optional(),
    issuedAt: z.date().refine((d) => Number.isFinite(d.getTime()), {
      message: 'issuedAt must be a valid Date',
    }),
    snapshot: invoiceSnapshotSchema,
  })
  .strict()
  .superRefine(validateInvoiceKind);

export type InvoiceSeller = z.infer<typeof invoiceSellerSchema>;
export type InvoiceBilling = z.infer<typeof invoiceBillingSchema>;
export type InvoiceBuyer = z.infer<typeof invoiceBuyerSchema>;
export type InvoiceLine = z.infer<typeof invoiceLineSchema>;
export type InvoiceTotals = z.infer<typeof invoiceTotalsSchema>;
export type InvoicePayment = z.infer<typeof invoicePaymentSchema>;
export type InvoiceSnapshot = z.infer<typeof invoiceSnapshotSchema>;
export type Invoice = z.infer<typeof invoiceSchema>;

export const parseInvoiceSnapshot = (input: unknown): InvoiceSnapshot =>
  invoiceSnapshotSchema.parse(input);
export const safeParseInvoiceSnapshot = (input: unknown) =>
  invoiceSnapshotSchema.safeParse(input);
export const parseInvoice = (input: unknown): Invoice => invoiceSchema.parse(input);
export const safeParseInvoice = (input: unknown) => invoiceSchema.safeParse(input);
