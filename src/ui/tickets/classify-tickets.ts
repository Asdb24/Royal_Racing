export type TicketGroupKey = 'upcoming' | 'past' | 'cancelled';

export interface ClassifiableTicket {
  status: 'valid' | 'used' | 'cancelled';
  raceDayStatus: string;
  firstRaceAt: Date;
}

export interface GroupedTickets<T extends ClassifiableTicket> {
  upcoming: T[];
  past: T[];
  cancelled: T[];
}

export function classifyTicket(ticket: ClassifiableTicket, now: Date): TicketGroupKey {
  if (ticket.status === 'cancelled' || ticket.raceDayStatus === 'cancelled') {
    return 'cancelled';
  }
  if (
    ticket.status === 'used' ||
    ticket.raceDayStatus === 'finished' ||
    ticket.firstRaceAt.getTime() < now.getTime()
  ) {
    return 'past';
  }
  return 'upcoming';
}

export function groupTickets<T extends ClassifiableTicket>(
  tickets: readonly T[],
  now: Date,
): GroupedTickets<T> {
  const upcoming: T[] = [];
  const past: T[] = [];
  const cancelled: T[] = [];
  for (const ticket of tickets) {
    const group = classifyTicket(ticket, now);
    if (group === 'upcoming') upcoming.push(ticket);
    else if (group === 'past') past.push(ticket);
    else cancelled.push(ticket);
  }
  return { upcoming, past, cancelled };
}
