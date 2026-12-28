import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  addOns, orderAddOns, orderItems, orders, raceDayAddOns, raceDays,
  seats, settings, stands, users, venues,
} from '@/db/schema';
import { loadPrimaryRaceName } from './primary-race';
import { invoiceSellerSchema, type Currency, type InvoiceLine, type InvoiceSeller, type LocalizedText } from './snapshot';
import { splitTax } from './tax';

export const DEFAULT_SELLER_INFO: InvoiceSeller = {
  name: { en: 'Royal Racing (Demo)', ja: 'Royal Racing（デモ）', vi: 'Royal Racing (Demo)' },
  address: {
    en: '2-14-8 Demo-cho, Chiyoda-ku, Tokyo 100-0000, Japan',
    ja: '〒100-0000 東京都千代田区デモ町2-14-8',
    vi: '2-14-8 Demo-cho, Quận Chiyoda, Tokyo 100-0000, Nhật Bản',
  },
  supportEmail: 'support@royal-racing.example',
};

const STAND_LABELS: Record<'bend' | 'main' | 'finish' | 'standing', LocalizedText> = {
  bend: { en: 'Final Bend', ja: '第4コーナー', vi: 'Khúc cua cuối' },
  main: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
  finish: { en: 'Finish Line Stand', ja: 'ゴール前スタンド', vi: 'Khán đài Vạch đích' },
  standing: { en: 'Trackside Standing', ja: '立ち見エリア', vi: 'Khu vé đứng' },
};

const GATEWAY_METHOD_LABELS: Record<'stripe' | 'simulator', LocalizedText> = {
  stripe: { en: 'Card (Stripe test)', ja: 'カード（Stripeテスト）', vi: 'Thẻ (Stripe thử)' },
  simulator: { en: 'Simulator test card', ja: 'テストカード', vi: 'Thẻ thử giả lập' },
};

export const standDisplayName = (code: 'bend' | 'main' | 'finish' | 'standing'): LocalizedText => STAND_LABELS[code];
export const paymentMethodLabel = (gateway: 'stripe' | 'simulator'): LocalizedText => GATEWAY_METHOD_LABELS[gateway];

export async function loadSellerInfo(tx: Db): Promise<InvoiceSeller> {
  const [row] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'seller_info'));
  const parsed = invoiceSellerSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_SELLER_INFO;
}

export async function loadOrderHeaderForInvoice(tx: Db, orderId: number) {
  const [row] = await tx
    .select({
      id: orders.id, code: orders.code, userId: orders.userId, raceDayId: orders.raceDayId,
      currency: orders.currency, totalMinor: orders.totalMinor, taxRateBps: orders.taxRateBps,
      billing: orders.billing, onDate: raceDays.onDate, refundPolicy: raceDays.refundPolicy,
      venueNameEn: venues.nameEn, venueNameJa: venues.nameJa,
    })
    .from(orders).innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id)).where(eq(orders.id, orderId));
  if (!row) throw new Error(`Order ${orderId} not found when building invoice snapshot`);
  const userRows = row.userId ? await tx.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, row.userId)) : [];
  const venueName: LocalizedText = { en: row.venueNameEn, ja: row.venueNameJa ?? row.venueNameEn, vi: row.venueNameEn };
  const raceName = await loadPrimaryRaceName(tx, row.raceDayId, venueName);
  return { order: row, buyer: userRows[0] ?? { name: 'Deleted Account', email: 'deleted@royal-racing.example' }, raceName, venueName };
}

async function loadTicketLines(tx: Db, orderId: number, raceDate: string, raceName: LocalizedText, venueName: LocalizedText): Promise<InvoiceLine[]> {
  const rows = await tx.select({ standCode: stands.code, standKind: stands.kind, row: seats.row, number: seats.number, priceMinor: orderItems.priceMinor })
    .from(orderItems).innerJoin(stands, eq(orderItems.standId, stands.id)).innerJoin(seats, eq(orderItems.seatId, seats.id))
    .where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.id));
  const grouped = new Map<string, { standCode: 'bend' | 'main' | 'finish' | 'standing'; unitMinor: number; seatLabels: string[]; count: number }>();
  for (const item of rows) {
    const key = `${item.standCode}:${item.priceMinor}`;
    const entry = grouped.get(key) ?? { standCode: item.standCode, unitMinor: item.priceMinor, seatLabels: [], count: 0 };
    entry.count++;
    if (item.standKind === 'reserved') entry.seatLabels.push(`${item.row}${item.number}`);
    grouped.set(key, entry);
  }
  return [...grouped.values()].map((g) => ({
    kind: 'ticket' as const, raceName, venueName, standName: standDisplayName(g.standCode),
    raceDate, seatLabels: g.seatLabels, unitMinor: g.unitMinor, quantity: g.count, totalMinor: g.unitMinor * g.count,
  }));
}

async function loadAddOnLines(tx: Db, orderId: number, raceDate: string, venueName: LocalizedText): Promise<InvoiceLine[]> {
  const rows = await tx.select({ kind: addOns.kind, nameEn: addOns.nameEn, nameJa: addOns.nameJa, nameVi: addOns.nameVi, unitMinor: orderAddOns.unitMinor, quantity: orderAddOns.quantity })
    .from(orderAddOns).innerJoin(raceDayAddOns, eq(orderAddOns.raceDayAddOnId, raceDayAddOns.id)).innerJoin(addOns, eq(raceDayAddOns.addOnId, addOns.id))
    .where(eq(orderAddOns.orderId, orderId)).orderBy(asc(orderAddOns.id));
  return rows.map((ao) => ({
    kind: 'add_on' as const, addOnKind: ao.kind, name: { en: ao.nameEn, ja: ao.nameJa, vi: ao.nameVi },
    venueName, raceDate, unitMinor: ao.unitMinor, quantity: ao.quantity, totalMinor: ao.unitMinor * ao.quantity,
  }));
}

export async function loadInvoiceLines(tx: Db, orderId: number, raceDate: string, raceName: LocalizedText, venueName: LocalizedText): Promise<InvoiceLine[]> {
  const [ticketLines, addOnLines] = await Promise.all([
    loadTicketLines(tx, orderId, raceDate, raceName, venueName),
    loadAddOnLines(tx, orderId, raceDate, venueName),
  ]);
  return [...ticketLines, ...addOnLines];
}

export function buildNegativeTotals(amountMinor: number, taxRateBps: number, currency: Currency) {
  const split = splitTax(Math.abs(amountMinor), taxRateBps);
  return {
    netMinor: split.netMinor === 0 ? 0 : -split.netMinor,
    taxMinor: split.taxMinor === 0 ? 0 : -split.taxMinor,
    taxRateBps, totalMinor: amountMinor === 0 ? 0 : -Math.abs(amountMinor), currency,
  };
}
