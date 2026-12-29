import { desc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { invoices, payments, refunds } from '@/db/schema';
import { allocateInvoiceNumber } from './numbering';
import { parseInvoiceSnapshot, type Currency, type InvoiceKind, type InvoiceLine, type InvoiceSnapshot, type LocalizedText } from './snapshot';
import { loadInvoiceLines, loadOrderHeaderForInvoice, loadSellerInfo, paymentMethodLabel } from './snapshot-builder';
import { computeAdjustmentTaxSplit, splitTax } from './tax';

export interface StoredInvoice {
  id: number; number: string; year: number; seq: number; kind: InvoiceKind;
  originalId: number | null; orderId: number; refundId: number | null;
  snapshot: InvoiceSnapshot; totalMinor: number; currency: Currency; issuedAt: Date;
}
export interface IssueInvoiceOptions { issuedAt?: Date; paymentId?: number; }
export interface IssueAdjustmentInput {
  reason: LocalizedText; lines: InvoiceLine[]; amountMinor: number;
  paymentStatus: 'partially_refunded' | 'refunded'; issuedAt?: Date;
}

const readClock = async (tx: Db) => new Date((await queryRows<{ now: Date | string }>(tx, sql`SELECT clock_timestamp() AS now`))[0]!.now);

async function buildSaleSnapshot(tx: Db, orderId: number, paymentId?: number) {
  const { order, buyer, raceName, venueName } = await loadOrderHeaderForInvoice(tx, orderId);
  const seller = await loadSellerInfo(tx);
  const paymentRows = paymentId
    ? await tx.select().from(payments).where(eq(payments.id, paymentId))
    : await tx.select().from(payments).where(sql`${payments.orderId} = ${orderId} AND ${payments.status} = 'succeeded'`).orderBy(desc(payments.paidAt), desc(payments.id)).limit(1);
  const payment = paymentRows[0];
  if (!payment || !payment.paidAt) throw new Error(`No succeeded payment found for order ${orderId} when issuing invoice`);

  const lines = await loadInvoiceLines(tx, orderId, order.onDate, raceName, venueName);
  const tax = splitTax(order.totalMinor, order.taxRateBps);
  const b = order.billing;
  const billing = b && (b.companyName || b.address || b.taxId)
    ? { ...(b.companyName ? { companyName: b.companyName } : {}), ...(b.address ? { address: b.address } : {}), ...(b.taxId ? { taxId: b.taxId } : {}) }
    : undefined;
  const snapshot = parseInvoiceSnapshot({
    orderCode: order.code, seller, buyer: { name: buyer.name, email: buyer.email, ...(billing ? { billing } : {}) },
    lines, totals: { netMinor: tax.netMinor, taxMinor: tax.taxMinor, taxRateBps: order.taxRateBps, totalMinor: order.totalMinor, currency: order.currency },
    payment: {
      gateway: payment.gateway, methodLabel: paymentMethodLabel(payment.gateway),
      cardBrand: payment.cardBrand ?? null, cardLast4: payment.cardLast4 ?? null,
      transactionRef: payment.chargeRef ?? payment.gatewayRef, paidAt: payment.paidAt.toISOString(), status: 'paid',
    },
    refundPolicy: order.refundPolicy,
  });
  return { order, snapshot };
}

export async function issueInvoice(tx: Db, orderId: number, options: IssueInvoiceOptions = {}): Promise<StoredInvoice> {
  const [existing] = await tx.select().from(invoices).where(sql`${invoices.orderId} = ${orderId} AND ${invoices.kind} = 'invoice'`);
  if (existing) return existing;
  const { order, snapshot } = await buildSaleSnapshot(tx, orderId, options.paymentId);
  const issuedAt = options.issuedAt ?? (await readClock(tx));
  const allocated = await allocateInvoiceNumber(tx, issuedAt);
  const [inserted] = await tx.insert(invoices).values({
    number: allocated.number, year: allocated.year, seq: allocated.seq, kind: 'invoice',
    orderId, snapshot, totalMinor: order.totalMinor, currency: order.currency, issuedAt,
  }).returning();
  return inserted!;
}

export async function issueAdjustment(tx: Db, refundId: number, input: IssueAdjustmentInput): Promise<StoredInvoice> {
  const [existing] = await tx.select().from(invoices).where(eq(invoices.refundId, refundId));
  if (existing) return existing;
  const [refund] = await tx.select().from(refunds).where(eq(refunds.id, refundId));
  if (!refund) throw new Error(`Refund ${refundId} not found when issuing adjustment`);
  const [original] = await tx.select().from(invoices).where(sql`${invoices.orderId} = ${refund.orderId} AND ${invoices.kind} = 'invoice'`);
  if (!original) throw new Error(`Original invoice not found for order ${refund.orderId}`);
  const priorAdjustments = await tx
    .select({ totalMinor: invoices.totalMinor, snapshot: invoices.snapshot })
    .from(invoices)
    .where(sql`${invoices.originalId} = ${original.id} AND ${invoices.kind} = 'adjustment'`);
  let priorRefundedTotalMinor = 0;
  let priorRefundedTaxMinor = 0;
  for (const prior of priorAdjustments) {
    priorRefundedTotalMinor += Math.abs(prior.totalMinor);
    priorRefundedTaxMinor += Math.abs(prior.snapshot.totals.taxMinor);
  }
  const absAmount = Math.abs(input.amountMinor);
  const taxRateBps = original.snapshot.totals.taxRateBps;
  const split = computeAdjustmentTaxSplit({
    amountMinor: absAmount,
    originalTotalMinor: original.totalMinor,
    originalTaxMinor: original.snapshot.totals.taxMinor,
    priorRefundedTotalMinor,
    priorRefundedTaxMinor,
    rateBps: taxRateBps,
  });
  const totals = {
    netMinor: split.netMinor === 0 ? 0 : -split.netMinor,
    taxMinor: split.taxMinor === 0 ? 0 : -split.taxMinor,
    taxRateBps,
    totalMinor: absAmount === 0 ? 0 : -absAmount,
    currency: original.currency,
  };
  const snapshot = parseInvoiceSnapshot({
    orderCode: original.snapshot.orderCode, seller: original.snapshot.seller, buyer: original.snapshot.buyer,
    lines: input.lines, totals, payment: { ...original.snapshot.payment, status: input.paymentStatus },
    refundPolicy: original.snapshot.refundPolicy, originalInvoiceNumber: original.number, adjustmentReason: input.reason,
  });
  const issuedAt = input.issuedAt ?? (await readClock(tx));
  const allocated = await allocateInvoiceNumber(tx, issuedAt);
  const [inserted] = await tx.insert(invoices).values({
    number: allocated.number, year: allocated.year, seq: allocated.seq, kind: 'adjustment',
    originalId: original.id, orderId: refund.orderId, refundId, snapshot, totalMinor: totals.totalMinor, currency: original.currency, issuedAt,
  }).returning();
  return inserted!;
}
