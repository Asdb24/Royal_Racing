import { describe, expect, it } from 'vitest';
import { classifyTicket, groupTickets } from './classify-tickets';

const now = new Date('2027-04-01T12:00:00.000Z');
const future = new Date('2027-05-01T15:00:00.000Z');
const past = new Date('2027-03-01T15:00:00.000Z');

describe('classifyTicket', () => {
  it('classifies valid future on_sale tickets as upcoming', () => {
    expect(
      classifyTicket({ status: 'valid', raceDayStatus: 'on_sale', firstRaceAt: future }, now),
    ).toBe('upcoming');
  });

  it('classifies used, finished, and elapsed tickets as past', () => {
    expect(
      classifyTicket({ status: 'used', raceDayStatus: 'on_sale', firstRaceAt: future }, now),
    ).toBe('past');
    expect(
      classifyTicket({ status: 'valid', raceDayStatus: 'finished', firstRaceAt: future }, now),
    ).toBe('past');
    expect(
      classifyTicket({ status: 'valid', raceDayStatus: 'on_sale', firstRaceAt: past }, now),
    ).toBe('past');
  });

  it('classifies cancelled tickets and cancelled race days as cancelled', () => {
    expect(
      classifyTicket({ status: 'cancelled', raceDayStatus: 'on_sale', firstRaceAt: future }, now),
    ).toBe('cancelled');
    expect(
      classifyTicket({ status: 'valid', raceDayStatus: 'cancelled', firstRaceAt: future }, now),
    ).toBe('cancelled');
  });

  it('groups tickets cleanly without dropping items', () => {
    const grouped = groupTickets(
      [
        { id: 1, status: 'valid', raceDayStatus: 'on_sale', firstRaceAt: future },
        { id: 2, status: 'used', raceDayStatus: 'on_sale', firstRaceAt: future },
        { id: 3, status: 'cancelled', raceDayStatus: 'on_sale', firstRaceAt: future },
      ],
      now,
    );
    expect(grouped.upcoming.map((t) => t.id)).toEqual([1]);
    expect(grouped.past.map((t) => t.id)).toEqual([2]);
    expect(grouped.cancelled.map((t) => t.id)).toEqual([3]);
  });
});
