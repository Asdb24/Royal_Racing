import crypto from 'node:crypto';
import type { Db } from '@/db/client';
import { tickets } from '@/db/schema';

const TICKET_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const TICKET_CODE_LENGTH = 11;

export function generateTicketCode(): string {
  let suffix = '';
  for (let i = 0; i < TICKET_CODE_LENGTH; i++) {
    suffix += TICKET_CODE_ALPHABET[crypto.randomInt(TICKET_CODE_ALPHABET.length)]!;
  }
  return `T${suffix}`;
}

export interface IssuedTicketRow {
  id: number;
  code: string;
  orderId: number;
  orderItemId: number;
  raceDayId: number;
  seatId: number;
  holderId: string | null;
  status: 'valid' | 'used' | 'cancelled';
  qrVersion: number;
}

export interface IssueTicketsInput {
  orderId: number;
  raceDayId: number;
  holderId: string | null;
  items: ReadonlyArray<{ orderItemId: number; seatId: number }>;
}

export async function issueTicketsForOrder(
  tx: Db,
  input: IssueTicketsInput,
): Promise<IssuedTicketRow[]> {
  if (input.items.length === 0) return [];
  const rows = await tx
    .insert(tickets)
    .values(
      input.items.map((item) => ({
        code: generateTicketCode(),
        orderId: input.orderId,
        orderItemId: item.orderItemId,
        raceDayId: input.raceDayId,
        seatId: item.seatId,
        holderId: input.holderId,
        status: 'valid' as const,
        qrVersion: 1,
      })),
    )
    .returning({
      id: tickets.id,
      code: tickets.code,
      orderId: tickets.orderId,
      orderItemId: tickets.orderItemId,
      raceDayId: tickets.raceDayId,
      seatId: tickets.seatId,
      holderId: tickets.holderId,
      status: tickets.status,
      qrVersion: tickets.qrVersion,
    });
  return rows;
}
