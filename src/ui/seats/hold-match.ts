import type { HoldBarOrder } from './hold-bar';
import type { StandCode } from './types';

function isOrderActive(order: HoldBarOrder | null, slug: string, nowMs: number): order is HoldBarOrder {
  if (!order || order.raceDaySlug !== slug || order.items.length === 0) return false;
  const expMs = Date.parse(order.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function resolveReservedCheckoutHref(
  order: HoldBarOrder | null,
  slug: string,
  standCode: StandCode,
  selectedIds: readonly number[],
  nowMs: number,
): string | null {
  if (!isOrderActive(order, slug, nowMs) || selectedIds.length === 0) return null;
  if (order.items.some((item) => item.standCode === 'standing' || item.standCode !== standCode)) {
    return null;
  }
  if (order.items.length !== selectedIds.length) return null;
  const heldSet = new Set(order.items.map((item) => item.seatId));
  return selectedIds.every((id) => heldSet.has(id)) ? `/checkout/${order.code}` : null;
}

export function resolveStandingCheckoutHref(
  order: HoldBarOrder | null,
  slug: string,
  standingCount: number,
  nowMs: number,
): string | null {
  if (!isOrderActive(order, slug, nowMs) || standingCount <= 0) return null;
  if (!order.items.every((item) => item.standCode === 'standing')) return null;
  return order.items.length === standingCount ? `/checkout/${order.code}` : null;
}

/** Standing places this visitor already holds. A new hold replaces them, so they are still theirs to choose. */
export function countStandingHeld(order: HoldBarOrder | null, slug: string): number {
  if (!order || order.raceDaySlug !== slug) return 0;
  return order.items.every((item) => item.standCode === 'standing') ? order.items.length : 0;
}
