import { NextResponse } from 'next/server';
import { z } from 'zod';
import { MAX_PG_INT4 } from '@/db/int4';
import type { ResaleError } from '@/modules/resale';

export const PRIVATE_NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export function resaleErrorStatus(error: ResaleError): number {
  switch (error) {
    case 'FORBIDDEN':
    case 'EMAIL_NOT_VERIFIED':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'ALREADY_LISTED':
    case 'TRANSFER_PENDING':
    case 'LISTING_CURRENTLY_HELD':
    case 'LISTING_NOT_AVAILABLE':
    case 'SELF_PURCHASE_NOT_ALLOWED':
    case 'LIMIT_EXCEEDED':
      return 409;
    case 'INVALID_PRICE':
    case 'PRICE_ABOVE_ORIGINAL':
    case 'BUNDLE_RESALE_UNSUPPORTED':
    case 'LAST_TICKET_WITH_ADD_ONS':
    case 'TICKET_NOT_VALID':
    case 'SALES_CLOSED':
      return 422;
    case 'TOO_MANY_REQUESTS':
      return 429;
  }
}

export function jsonError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: PRIVATE_NO_STORE });
}

export function parsePositiveIntParam(raw: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_PG_INT4 ? n : null;
}

const positiveIntParam = z.string().transform((raw, ctx) => {
  const value = parsePositiveIntParam(raw);
  if (value !== null) return value;
  ctx.addIssue({ code: 'custom', message: 'Expected a positive whole number' });
  return z.NEVER;
});

export const listResaleQuerySchema = z.object({
  raceDayId: positiveIntParam.optional(),
  standId: positiveIntParam.optional(),
  sort: z.enum(['price_asc', 'recent']).default('price_asc'),
  limit: positiveIntParam.optional(),
  cursor: z.string().optional(),
});

export const createResaleBodySchema = z.object({
  ticketCode: z.string().trim().min(1).max(32),
  askPriceMinor: z.number().int().positive().max(MAX_PG_INT4),
});

/** A readable request whose only fault is the price is answered as a price error, not a malformed request. */
export function isInvalidPriceOnly(error: z.ZodError): boolean {
  return error.issues.every((issue) => issue.path[0] === 'askPriceMinor');
}

export const holdResaleBodySchema = z.object({
  locale: z.enum(['en', 'ja', 'vi']).default('en'),
});
