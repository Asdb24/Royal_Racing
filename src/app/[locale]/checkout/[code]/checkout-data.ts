import { eq, inArray, sql } from 'drizzle-orm';
import { db, queryRows } from '@/db/client';
import { packages, raceDays } from '@/db/schema';
import type { Locale } from '@/i18n/routing';
import { getLimits, getPhase7Limits } from '@/modules/booking';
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
  raceDayId: number;
  onDate: string;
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
  race_day_id: number;
  on_date: string;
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
      raceDayId: Number(row.race_day_id),
      onDate: row.on_date,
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
  raceDayIds: readonly number[],
  orderId: number,
): Promise<RawAddOnOptionRow[]> {
  if (raceDayIds.length === 0) return [];
  const dayList = sql.join([...new Set(raceDayIds)].sort((a, b) => a - b).map((id) => sql`${id}::int`), sql`, `);
  return queryRows<RawAddOnOptionRow>(
    database,
    sql`
      SELECT
        rdao.id, rdao.race_day_id, rd.on_date::text AS on_date, ao.kind, ao.name_en, ao.name_ja, ao.name_vi,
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
      JOIN race_days rd ON rd.id = rdao.race_day_id
      JOIN add_ons ao ON ao.id = rdao.add_on_id
      WHERE rdao.race_day_id IN (${dayList})
      ORDER BY rd.first_race_at ASC, rdao.race_day_id ASC, rdao.id ASC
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
  const orderDayIds = [...new Set([order.raceDay.id, ...order.items.map((i) => i.raceDayId)])].sort((a, b) => a - b);
  const [dayRows, pkgRows, primaryRace, limits, phase7, addOnRows] = await Promise.all([
    database
      .select({ id: raceDays.id, status: raceDays.status, refundPolicy: raceDays.refundPolicy })
      .from(raceDays)
      .where(inArray(raceDays.id, orderDayIds)),
    order.packageId !== null
      ? database.select({ status: packages.status }).from(packages).where(eq(packages.id, order.packageId))
      : Promise.resolve([]),
    loadPrimaryRaceName(database, order.raceDay.id, fallbackVenue),
    getLimits(database),
    getPhase7Limits(database),
    queryAddOnOptions(database, orderDayIds, order.id),
  ]);

  const day = dayRows.find((d) => d.id === order.raceDay.id);
  if (!day) return null;
  const anyDayClosed = dayRows.length !== orderDayIds.length || dayRows.some((d) => d.status !== 'on_sale');
  const packageCancelled = order.packageId !== null && pkgRows[0]?.status === 'cancelled';
  const effectiveStatus = packageCancelled ? 'cancelled' : anyDayClosed ? (day.status === 'on_sale' ? 'closed' : day.status) : day.status;

  const isResaleOrder = (order.resaleListingId ?? null) !== null;
  const existingById = new Map(order.addOns.map((a) => [a.raceDayAddOnId, a.quantity]));
  return {
    order,
    raceNameEn: primaryRace.en,
    raceNameJa:
      primaryRace.ja === primaryRace.en || primaryRace.ja === order.raceDay.venueNameJa
        ? null
        : primaryRace.ja,
    raceDayStatus: effectiveStatus,
    refundPolicy: day.refundPolicy,
    nowIso: now.toISOString(),
    holdMinutes: order.isWaitlistOrder ? phase7.waitlistOfferMinutes : limits.holdMinutes,
    maxExtensions: order.isWaitlistOrder || isResaleOrder ? 0 : limits.holdExtensions,
    gateways: availableGateways(buildPaymentGateways()),
    addOnOptions: isResaleOrder ? [] : mapAddOnOptions(addOnRows, existingById),
    hasDeclinedAttempt: order.payments[0]?.status === 'declined',
  };
}
