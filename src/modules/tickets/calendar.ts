export type CalendarLocale = 'en' | 'ja' | 'vi';

export type LocalizedName = {
  en: string;
  ja: string;
  vi: string;
};

export type CalendarTicket = {
  code: string;
  raceName: LocalizedName;
  venueName: LocalizedName;
  venueRegion: string;
  venueTimezone: string;
  standName: LocalizedName;
  seatLabel?: string | null;
  startsAt: Date;
  durationMinutes?: number;
  orderCode?: string;
  generatedAt?: Date;
  sequence?: number;
};

const DEFAULT_DURATION_MINUTES = 120;
const SEQUENCE_EPOCH_MS = Date.UTC(2025, 0, 1);
const MAX_LINE_OCTETS = 75;
const CRLF = '\r\n';
const encoder = new TextEncoder();

const INTL_LOCALE: Record<CalendarLocale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};

const LABELS: Record<
  CalendarLocale,
  {
    localStart: string;
    stand: string;
    seat: string;
    generalAdmission: string;
    order: string;
    ticket: string;
    demo: string;
  }
> = {
  en: {
    localStart: 'Local start',
    stand: 'Stand',
    seat: 'Seat',
    generalAdmission: 'General admission',
    order: 'Order',
    ticket: 'Ticket',
    demo: 'DEMO ticket, no entry or cash value.',
  },
  ja: {
    localStart: '現地発走時刻',
    stand: 'スタンド',
    seat: '座席',
    generalAdmission: '立ち見エリア',
    order: '注文番号',
    ticket: 'チケット番号',
    demo: 'DEMOチケットです。実際の入場や払戻には使えません。',
  },
  vi: {
    localStart: 'Giờ địa phương',
    stand: 'Khán đài',
    seat: 'Ghế',
    generalAdmission: 'Vé đứng',
    order: 'Mã đơn',
    ticket: 'Mã vé',
    demo: 'Vé DEMO, không dùng để vào cổng thật.',
  },
};

function sanitizeText(raw: string): string {
  return raw
    .replace(/\r\n|\r|\n|\u0085|\u2028|\u2029/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
}

function escapeIcsText(raw: string): string {
  return sanitizeText(raw)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatUtcTimestamp(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

function formatLocalStart(date: Date, timezone: string, locale: CalendarLocale): string {
  const fmt = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  });
  return fmt.format(date);
}

function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= MAX_LINE_OCTETS) {
    return line;
  }
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const limit = chunks.length === 0 ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1;
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.join(`${CRLF} `);
}

function buildDescription(ticket: CalendarTicket, locale: CalendarLocale): string {
  const labels = LABELS[locale];
  const localTime = formatLocalStart(ticket.startsAt, ticket.venueTimezone, locale);
  const standLine = `${labels.stand}: ${sanitizeText(ticket.standName[locale])}`;
  const seatLine = ticket.seatLabel
    ? `${labels.seat}: ${sanitizeText(ticket.seatLabel)}`
    : labels.generalAdmission;
  const parts = [
    `${labels.localStart}: ${localTime}`,
    standLine,
    seatLine,
    `${labels.ticket}: ${sanitizeText(ticket.code)}`,
  ];
  if (ticket.orderCode) {
    parts.push(`${labels.order}: ${sanitizeText(ticket.orderCode)}`);
  }
  parts.push(labels.demo);
  return parts.map(escapeIcsText).join('\\n');
}

function buildVEventLines(ticket: CalendarTicket, locale: CalendarLocale): string[] {
  if (!Number.isFinite(ticket.startsAt.getTime())) {
    throw new RangeError('startsAt must be a valid date');
  }
  const durationMinutes = ticket.durationMinutes ?? DEFAULT_DURATION_MINUTES;
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new RangeError('durationMinutes must be a positive number');
  }
  const endsAt = new Date(ticket.startsAt.getTime() + durationMinutes * 60_000);
  if (!Number.isFinite(endsAt.getTime())) {
    throw new RangeError('durationMinutes overflows calendar date range');
  }
  const safeCode = sanitizeText(ticket.code).trim().replace(/[^A-Za-z0-9._-]/g, '-');
  if (safeCode.length === 0 || !/[A-Za-z0-9]/.test(safeCode)) {
    throw new RangeError('ticket code must contain an alphanumeric character');
  }
  const generatedAt = ticket.generatedAt ?? new Date();
  if (!Number.isFinite(generatedAt.getTime())) {
    throw new RangeError('generatedAt must be a valid date');
  }
  const sequence =
    ticket.sequence ??
    Math.max(0, Math.floor((generatedAt.getTime() - SEQUENCE_EPOCH_MS) / 1000));
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new RangeError('sequence must be a non-negative integer');
  }
  const location = `${sanitizeText(ticket.venueName[locale])}, ${sanitizeText(ticket.venueRegion)}`;
  return [
    'BEGIN:VEVENT',
    `UID:ticket-${safeCode}@royal-racing.example`,
    `DTSTAMP:${formatUtcTimestamp(generatedAt)}`,
    `SEQUENCE:${sequence}`,
    `DTSTART:${formatUtcTimestamp(ticket.startsAt)}`,
    `DTEND:${formatUtcTimestamp(endsAt)}`,
    `SUMMARY:${escapeIcsText(ticket.raceName[locale])}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DESCRIPTION:${buildDescription(ticket, locale)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
  ];
}

export function ticketCalendar(
  ticket: CalendarTicket,
  locale: CalendarLocale,
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Royal Racing//Ticket Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...buildVEventLines(ticket, locale),
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join(CRLF)}${CRLF}`;
}

export function bundleCalendar(
  input: { orderCode: string; events: ReadonlyArray<CalendarTicket> },
  locale: CalendarLocale,
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Royal Racing//Ticket Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...input.events.flatMap((event) =>
      buildVEventLines({ ...event, orderCode: event.orderCode ?? input.orderCode }, locale),
    ),
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join(CRLF)}${CRLF}`;
}
