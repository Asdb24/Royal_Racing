import { describe, expect, it, vi } from 'vitest';
import { bundleCalendar, ticketCalendar, type CalendarTicket } from './calendar';

const derbyTicket: CalendarTicket = {
  code: 'T-DERBY0001',
  raceName: {
    en: 'Kentucky Derby',
    ja: 'ケンタッキーダービー',
    vi: 'Kentucky Derby',
  },
  venueName: {
    en: 'Churchill Downs',
    ja: 'チャーチルダウンズ競馬場',
    vi: 'Trường đua Churchill Downs',
  },
  venueRegion: 'Louisville, KY',
  venueTimezone: 'America/Kentucky/Louisville',
  standName: {
    en: 'Main Grandstand',
    ja: 'メインスタンド',
    vi: 'Khán đài Chính',
  },
  seatLabel: 'E8',
  startsAt: new Date('2027-05-01T15:00:00.000Z'),
  orderCode: 'RR-8F3K2Q',
};

function unfoldIcs(ics: string): string {
  return ics.replace(/\r\n[ \t]/g, '');
}

describe('ticketCalendar core RFC 5545 output', () => {
  it('contains exact UTC DTSTART required by the plan and DTSTAMP/SEQUENCE from generation time', () => {
    const generatedAt = new Date('2026-12-30T01:00:00.000Z');
    const ics = ticketCalendar({ ...derbyTicket, generatedAt }, 'ja');
    expect(ics).toContain('DTSTART:20270501T150000Z');
    expect(ics).toContain('DTEND:20270501T170000Z');
    expect(ics).toContain('DTSTAMP:20261230T010000Z');
    expect(ics).toMatch(/SEQUENCE:\d+\r\n/);
    expect(ics).toContain('UID:ticket-T-DERBY0001@royal-racing.example');
  });

  it('uses current clock for DTSTAMP and increases SEQUENCE when generated later', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-30T01:00:00.000Z'));
      const earlier = ticketCalendar(derbyTicket, 'en');
      vi.setSystemTime(new Date('2026-12-30T02:00:00.000Z'));
      const later = ticketCalendar(derbyTicket, 'en');
      const seq = (ics: string) => Number(ics.match(/SEQUENCE:(\d+)/)?.[1]);
      expect(earlier).toContain('DTSTAMP:20261230T010000Z');
      expect(later).toContain('DTSTAMP:20261230T020000Z');
      expect(seq(later)).toBeGreaterThan(seq(earlier));
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses CRLF line endings and deterministic output for the same generatedAt', () => {
    const generatedAt = new Date('2026-12-30T01:00:00.000Z');
    const first = ticketCalendar({ ...derbyTicket, generatedAt, sequence: 3 }, 'en');
    const second = ticketCalendar({ ...derbyTicket, generatedAt, sequence: 3 }, 'en');
    expect(first).toBe(second);
    expect(first).toContain('SEQUENCE:3\r\n');
    expect(first).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(first).toMatch(/END:VCALENDAR\r\n$/);
    const bareLf = first.replace(/\r\n/g, '');
    expect(bareLf).not.toContain('\n');
    expect(bareLf).not.toContain('\r');
  });

  it('keeps localized text separated across en, ja, and vi', () => {
    const en = unfoldIcs(ticketCalendar(derbyTicket, 'en'));
    const ja = unfoldIcs(ticketCalendar(derbyTicket, 'ja'));
    const vi = unfoldIcs(ticketCalendar(derbyTicket, 'vi'));

    expect(unfoldIcs(en)).not.toMatch(/[\u2013\u2014]/);
    expect(unfoldIcs(ja)).not.toMatch(/[\u2013\u2014]/);
    expect(unfoldIcs(vi)).not.toMatch(/[\u2013\u2014]/);
    expect(en).toContain('SUMMARY:Kentucky Derby');
    expect(en).toContain('DEMO');
    expect(en).not.toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(en).not.toContain('Khán đài');

    expect(ja).toContain('SUMMARY:ケンタッキーダービー');
    expect(ja).toContain('メインスタンド');
    expect(ja).not.toContain('Khán đài');
    expect(ja).not.toContain('Main Grandstand');

    expect(vi).toContain('Khán đài Chính');
    expect(vi).toContain('Trường đua Churchill Downs');
    expect(vi).not.toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(vi).not.toContain('Main Grandstand');
  });
});

describe('ticketCalendar US DST and Tokyo timezones', () => {
  it('handles US DST spring-forward and fall-back accurately', () => {
    const beforeSpring = ticketCalendar(
      { ...derbyTicket, startsAt: new Date('2027-03-13T18:00:00.000Z') },
      'en',
    );
    const afterSpring = ticketCalendar(
      { ...derbyTicket, startsAt: new Date('2027-03-14T18:00:00.000Z') },
      'en',
    );
    const onFallBack = ticketCalendar(
      { ...derbyTicket, startsAt: new Date('2027-11-07T18:00:00.000Z') },
      'en',
    );
    const afterFallBack = ticketCalendar(
      { ...derbyTicket, startsAt: new Date('2027-11-08T18:00:00.000Z') },
      'en',
    );

    expect(unfoldIcs(beforeSpring)).toContain('13:00');
    expect(unfoldIcs(afterSpring)).toContain('14:00');
    expect(unfoldIcs(onFallBack)).toContain('13:00');
    expect(unfoldIcs(afterFallBack)).toContain('13:00');
    expect(beforeSpring).toContain('DTSTART:20270313T180000Z');
    expect(afterSpring).toContain('DTSTART:20270314T180000Z');
    expect(onFallBack).toContain('DTSTART:20271107T180000Z');
    expect(afterFallBack).toContain('DTSTART:20271108T180000Z');
  });

  it('formats Asia/Tokyo local start time accurately', () => {
    const tokyo: CalendarTicket = {
      ...derbyTicket,
      raceName: { en: 'Tokyo Yushun', ja: '東京優駿', vi: 'Tokyo Yushun' },
      venueName: {
        en: 'Tokyo Racecourse',
        ja: '東京競馬場',
        vi: 'Trường đua Tokyo',
      },
      venueRegion: 'Fuchu, Tokyo',
      venueTimezone: 'Asia/Tokyo',
      startsAt: new Date('2027-05-30T06:40:00.000Z'),
    };
    const ics = unfoldIcs(ticketCalendar(tokyo, 'ja'));
    expect(ics).toContain('DTSTART:20270530T064000Z');
    expect(ics).toContain('15:40');
  });
});

describe('ticketCalendar folding and escaping', () => {
  it('folds lines at most 75 UTF-8 octets without breaking multi-byte characters', () => {
    const longTicket: CalendarTicket = {
      ...derbyTicket,
      raceName: {
        en: 'R'.repeat(200),
        ja: '東京優駿日本ダービー記念特別競走'.repeat(8),
        vi: 'Giải đua ngựa mùa xuân đặc biệt tại Tokyo '.repeat(6),
      },
    };
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const ics = ticketCalendar(longTicket, locale);
      for (const line of ics.split('\r\n')) {
        if (line.length === 0) continue;
        expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
        expect(line).not.toContain('\uFFFD');
      }
      expect(unfoldIcs(ics)).toContain(longTicket.raceName[locale]);
    }
  });

  it('escapes delimiters and neutralizes CRLF header injection', () => {
    const malicious: CalendarTicket = {
      ...derbyTicket,
      raceName: {
        en: 'Derby; Special, Race\\One\r\nATTENDEE:evil@example.com',
        ja: 'Derby; Special, Race\\One\r\nATTENDEE:evil@example.com',
        vi: 'Derby; Special, Race\\One\r\nATTENDEE:evil@example.com',
      },
    };
    const ics = ticketCalendar(malicious, 'en');
    const lines = ics.split('\r\n');
    expect(lines.some((line) => line.startsWith('ATTENDEE:'))).toBe(false);
    expect(unfoldIcs(ics)).toContain(
      'SUMMARY:Derby\\; Special\\, Race\\\\One ATTENDEE:evil@example.com',
    );
  });

  it('strips C1 NEL, Unicode line separators, and bidi controls', () => {
    const tricky: CalendarTicket = {
      ...derbyTicket,
      raceName: {
        en: 'Safe\u0085Next\u2028Line\u2029End\u202ERLO',
        ja: 'Safe\u0085Next\u2028Line\u2029End\u202ERLO',
        vi: 'Safe\u0085Next\u2028Line\u2029End\u202ERLO',
      },
    };
    const unfolded = unfoldIcs(ticketCalendar(tricky, 'en'));
    expect(unfolded).toContain('SUMMARY:Safe Next Line EndRLO');
    expect(unfolded).not.toContain('\u202E');
    expect(unfolded).not.toContain('\u0085');
  });
});

describe('ticketCalendar UID sanitization and bundleCalendar folding', () => {
  it('strips dangerous characters from UID and folds bundleCalendar lines within 75 UTF-8 octets', () => {
    const ics = ticketCalendar({ ...derbyTicket, code: 'AB12\r\nATTENDEE:mailto:evil@attacker.com' }, 'en');
    const lines = unfoldIcs(ics).split('\r\n').filter((l) => l.length > 0);
    expect(lines.filter((l) => l.startsWith('ATTENDEE:'))).toHaveLength(0);
    expect(lines.find((l) => l.startsWith('UID:'))).toBe('UID:ticket-AB12-ATTENDEE-mailto-evil-attacker.com@royal-racing.example');

    const bundle = bundleCalendar(
      {
        orderCode: 'ORD-MULTI',
        events: [
          {
            ...derbyTicket,
            raceName: {
              en: 'A'.repeat(120),
              ja: '東京優駿日本ダービー記念競走'.repeat(5),
              vi: 'Giải đua ngựa hoàng gia đặc biệt'.repeat(5),
            },
          },
        ],
      },
      'ja',
    );
    const enc = new TextEncoder();
    for (const rawLine of bundle.split('\r\n')) {
      expect(enc.encode(rawLine).length).toBeLessThanOrEqual(75);
    }
  });
});

describe('ticketCalendar input validation', () => {
  it('rejects overflowing durationMinutes and empty/blank ticket codes', () => {
    expect(() =>
      ticketCalendar({ ...derbyTicket, durationMinutes: 1e15 }, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      ticketCalendar({ ...derbyTicket, code: '' }, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      ticketCalendar({ ...derbyTicket, code: '   ' }, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      ticketCalendar({ ...derbyTicket, code: '\r\n' }, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      ticketCalendar({ ...derbyTicket, generatedAt: new Date(NaN) }, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      ticketCalendar({ ...derbyTicket, sequence: -1 }, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      ticketCalendar({ ...derbyTicket, sequence: 1.5 }, 'en'),
    ).toThrow(RangeError);
  });
});
