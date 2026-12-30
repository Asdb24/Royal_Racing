import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  addOns, orderAddOns, orderItems, orders, raceDayAddOns, raceDays,
  seats, settings, stands, users, venues,
} from '@/db/schema';
import { standDisplayName } from '@/lib/stand-names';
import { loadPrimaryRaceName, loadPrimaryRaceNames, toLocalizedRaceName } from './primary-race';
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

const GATEWAY_METHOD_LABELS: Record<'stripe' | 'simulator', LocalizedText> = {
  stripe: { en: 'Card (Stripe test)', ja: 'カード（Stripeテスト）', vi: 'Thẻ (Stripe thử)' },
  simulator: { en: 'Simulator test card', ja: 'テストカード', vi: 'Thẻ thử giả lập' },
};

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

async function loadTicketLines(tx: Db, orderId: number, _fallbackRaceDate: string, _fallbackRaceName: LocalizedText, venueName: LocalizedText): Promise<InvoiceLine[]> {
  const rows = await tx
    .select({
      raceDayId: orderItems.raceDayId,
      onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt,
      standCode: stands.code,
      standKind: stands.kind,
      row: seats.row,
      number: seats.number,
      priceMinor: orderItems.priceMinor,
      direction: venues.direction,
    })
    .from(orderItems)
    .innerJoin(raceDays, eq(orderItems.raceDayId, raceDays.id))
    .innerJoin(stands, eq(orderItems.standId, stands.id))
    .innerJoin(venues, eq(stands.venueId, venues.id))
    .innerJoin(seats, eq(orderItems.seatId, seats.id))
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(raceDays.firstRaceAt), asc(orderItems.raceDayId), asc(stands.code), asc(orderItems.id));
  const raceNames = await loadPrimaryRaceNames(tx, rows.map((r) => r.raceDayId));
  const grouped = new Map<string, { raceDayId: number; onDate: string; standName: LocalizedText; unitMinor: number; seatLabels: string[]; count: number }>();
  for (const item of rows) {
    const key = `${item.raceDayId}:${item.standCode}:${item.priceMinor}`;
    const entry = grouped.get(key) ?? {
      raceDayId: item.raceDayId,
      onDate: item.onDate,
      standName: standDisplayName(item.standCode, item.direction),
      unitMinor: item.priceMinor,
      seatLabels: [],
      count: 0,
    };
    entry.count++;
    if (item.standKind === 'reserved') entry.seatLabels.push(`${item.row}${item.number}`);
    grouped.set(key, entry);
  }
  return [...grouped.values()].map((g) => ({
    kind: 'ticket' as const,
    raceName: toLocalizedRaceName(raceNames.get(g.raceDayId), venueName),
    venueName,
    standName: g.standName,
    raceDate: g.onDate,
    seatLabels: g.seatLabels,
    unitMinor: g.unitMinor,
    quantity: g.count,
    totalMinor: g.unitMinor * g.count,
  }));
}

async function loadAddOnLines(tx: Db, orderId: number, _fallbackRaceDate: string, venueName: LocalizedText): Promise<InvoiceLine[]> {
  const rows = await tx
    .select({
      onDate: raceDays.onDate,
      kind: addOns.kind,
      nameEn: addOns.nameEn,
      nameJa: addOns.nameJa,
      nameVi: addOns.nameVi,
      unitMinor: orderAddOns.unitMinor,
      quantity: orderAddOns.quantity,
    })
    .from(orderAddOns)
    .innerJoin(raceDayAddOns, eq(orderAddOns.raceDayAddOnId, raceDayAddOns.id))
    .innerJoin(raceDays, eq(raceDayAddOns.raceDayId, raceDays.id))
    .innerJoin(addOns, eq(raceDayAddOns.addOnId, addOns.id))
    .where(eq(orderAddOns.orderId, orderId))
    .orderBy(asc(raceDays.firstRaceAt), asc(orderAddOns.id));
  return rows.map((ao) => ({
    kind: 'add_on' as const,
    addOnKind: ao.kind,
    name: { en: ao.nameEn, ja: ao.nameJa, vi: ao.nameVi },
    venueName,
    raceDate: ao.onDate,
    unitMinor: ao.unitMinor,
    quantity: ao.quantity,
    totalMinor: ao.unitMinor * ao.quantity,
  }));
}

export async function loadInvoiceLines(tx: Db, orderId: number, raceDate: string, raceName: LocalizedText, venueName: LocalizedText): Promise<InvoiceLine[]> {
  const ticketLines = await loadTicketLines(tx, orderId, raceDate, raceName, venueName);
  const addOnLines = await loadAddOnLines(tx, orderId, raceDate, venueName);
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
