import { eq, sql } from 'drizzle-orm';
import { db, queryRows } from '@/db/client';
import { raceDays } from '@/db/schema';
import type { Locale } from '@/i18n/routing';
import { getLimits } from '@/modules/booking';
import { loadPrimaryRaceName } from '@/modules/invoicing';
import {
  availableGateways,
  buildPaymentGateways,
  getOrderView,
  type Currency,
  type Gateway,
  type OrderView,
} from '@/modules/payments';
import type { RefundPolicy } from '@/modules/tickets';

export interface CheckoutAddOnOption {
  raceDayAddOnId: number;
  kind: 'parking' | 'meal' | 'shuttle';
  nameEn: string;
  nameJa: string;
  nameVi: string;
  priceMinor: number;
  currency: Currency;
  capacity: number;
  remaining: number;
  selectedQuantity: number;
}

export interface CheckoutPageData {
  order: OrderView;
  raceNameEn: string;
  raceNameJa: string | null;
  raceDayStatus: string;
  refundPolicy: RefundPolicy;
  nowIso: string;
  holdMinutes: number;
  maxExtensions: number;
  gateways: Gateway[];
  addOnOptions: CheckoutAddOnOption[];
  hasDeclinedAttempt: boolean;
}

interface RawAddOnOptionRow {
  id: number;
  kind: 'parking' | 'meal' | 'shuttle';
  name_en: string;
  name_ja: string;
  name_vi: string;
  price_minor: number;
  currency: Currency;
  capacity: number;
  used_by_others: number;
}

export function localizedAddOnName(
  item: { nameEn: string; nameJa: string; nameVi: string },
  locale: Locale,
): string {
  if (locale === 'ja') return item.nameJa;
  if (locale === 'vi') return item.nameVi;
  return item.nameEn;
}

function mapAddOnOptions(
  addOnRows: readonly RawAddOnOptionRow[],
  existingById: ReadonlyMap<number, number>,
): CheckoutAddOnOption[] {
  return addOnRows.map((row) => {
    const id = Number(row.id);
    const capacity = Number(row.capacity);
    const used = Number(row.used_by_others);
    return {
      raceDayAddOnId: id,
      kind: row.kind,
      nameEn: row.name_en,
      nameJa: row.name_ja,
      nameVi: row.name_vi,
      priceMinor: Number(row.price_minor),
      currency: row.currency,
      capacity,
      remaining: Math.max(capacity - used, 0),
      selectedQuantity: existingById.get(id) ?? 0,
    };
  });
}

async function queryAddOnOptions(
  database: ReturnType<typeof db>,
  raceDayId: number,
  orderId: number,
): Promise<RawAddOnOptionRow[]> {
  return queryRows<RawAddOnOptionRow>(
    database,
    sql`
      SELECT
        rdao.id, ao.kind, ao.name_en, ao.name_ja, ao.name_vi,
        rdao.price_minor, rdao.currency, rdao.capacity,
        COALESCE((
          SELECT sum(oa.quantity)::int
          FROM order_add_ons oa
          JOIN orders o ON o.id = oa.order_id
          WHERE oa.race_day_add_on_id = rdao.id
            AND oa.order_id <> ${orderId}
            AND oa.cancelled_at IS NULL
            AND (
              o.status IN ('paid', 'partially_refunded')
              OR (o.status = 'pending' AND o.expires_at > clock_timestamp())
            )
        ), 0) AS used_by_others
      FROM race_day_add_ons rdao
      JOIN add_ons ao ON ao.id = rdao.add_on_id
      WHERE rdao.race_day_id = ${raceDayId}
      ORDER BY rdao.id ASC
    `,
  );
}

export async function loadCheckoutPageData(
  userId: string,
  code: string,
): Promise<CheckoutPageData | null> {
  const database = db();
  // Read first: a hold changed while this runs must look newer than this page.
  const [clock] = await queryRows<{ now: Date | string }>(database, sql`SELECT clock_timestamp() AS now`);
  const now = new Date(clock!.now);
  const order = await getOrderView(database, { userId, code });
  if (!order) return null;

  const fallbackVenue = {
    en: order.raceDay.venueNameEn,
    ja: order.raceDay.venueNameJa ?? order.raceDay.venueNameEn,
    vi: order.raceDay.venueNameEn,
  };
  const [dayRows, primaryRace, limits, addOnRows] = await Promise.all([
    database
      .select({ status: raceDays.status, refundPolicy: raceDays.refundPolicy })
      .from(raceDays)
      .where(eq(raceDays.id, order.raceDay.id)),
    loadPrimaryRaceName(database, order.raceDay.id, fallbackVenue),
    getLimits(database),
    queryAddOnOptions(database, order.raceDay.id, order.id),
  ]);

  const day = dayRows[0];
  if (!day) return null;

  const existingById = new Map(order.addOns.map((a) => [a.raceDayAddOnId, a.quantity]));
  return {
    order,
    raceNameEn: primaryRace.en,
    raceNameJa:
      primaryRace.ja === primaryRace.en || primaryRace.ja === order.raceDay.venueNameJa
        ? null
        : primaryRace.ja,
    raceDayStatus: day.status,
    refundPolicy: day.refundPolicy,
    nowIso: now.toISOString(),
    holdMinutes: limits.holdMinutes,
    maxExtensions: limits.holdExtensions,
    gateways: availableGateways(buildPaymentGateways()),
    addOnOptions: mapAddOnOptions(addOnRows, existingById),
    hasDeclinedAttempt: order.payments[0]?.status === 'declined',
  };
}
