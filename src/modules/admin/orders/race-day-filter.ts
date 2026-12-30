import { isPgId } from '@/db/int4';
import { sql, type SQL } from 'drizzle-orm';
import { escapeLikePattern } from '@/modules/race-days';

const ENGLISH_MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export interface ParsedRaceDayFilter {
  kind: 'id' | 'search';
  id?: number;
  raw: string;
  exactDate?: string;
  yearMonth?: string;
  tokens: string[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toValidIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function extractDateExpression(input: string): {
  exactDate?: string;
  yearMonth?: string;
  remainder: string;
} {
  const isoMatch = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(input);
  if (isoMatch) {
    const valid = toValidIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (valid) {
      return { exactDate: valid, remainder: input.replace(isoMatch[0], ' ') };
    }
  }

  const jaMatch = /(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/.exec(input);
  if (jaMatch) {
    const valid = toValidIsoDate(Number(jaMatch[1]), Number(jaMatch[2]), Number(jaMatch[3]));
    if (valid) {
      return { exactDate: valid, remainder: input.replace(jaMatch[0], ' ') };
    }
  }

  const dmyMatch = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(input);
  if (dmyMatch) {
    const valid = toValidIsoDate(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
    if (valid) {
      return { exactDate: valid, remainder: input.replace(dmyMatch[0], ' ') };
    }
  }

  const enMonthMatch = /\b([a-zA-Z]+)\s+(\d{1,2}),?\s+(\d{4})\b/.exec(input);
  if (enMonthMatch) {
    const month = ENGLISH_MONTHS[enMonthMatch[1]!.toLowerCase()];
    if (month) {
      const valid = toValidIsoDate(Number(enMonthMatch[3]), month, Number(enMonthMatch[2]));
      if (valid) {
        return { exactDate: valid, remainder: input.replace(enMonthMatch[0], ' ') };
      }
    }
  }

  const ymMatch = /\b(\d{4})[-/](\d{1,2})\b/.exec(input);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { yearMonth: `${year}-${pad2(month)}`, remainder: input.replace(ymMatch[0], ' ') };
    }
  }

  return { remainder: input };
}

export function parseRaceDayFilterInput(rawInput: string): ParsedRaceDayFilter {
  const raw = rawInput.trim();
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    if (isPgId(id)) {
      return { kind: 'id', id, raw, tokens: [] };
    }
    return { kind: 'id', id: -1, raw, tokens: [] };
  }

  const { exactDate, yearMonth, remainder } = extractDateExpression(raw);
  const tokens = remainder
    .split(/[\s,]+/)
    .map((t) => t.replace(/^[-]+|[-]+$/g, '').trim())
    .filter((t) => t.length > 0);

  return { kind: 'search', raw, exactDate, yearMonth, tokens };
}

export function buildRaceDayFilterSql(rawInput: string): SQL {
  const parsed = parseRaceDayFilterInput(rawInput);
  if (parsed.kind === 'id') {
    return parsed.id && parsed.id > 0
      ? sql`EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${parsed.id})`
      : sql`false`;
  }

  const parts: SQL[] = [];
  if (parsed.exactDate) {
    parts.push(sql`rd.on_date = ${parsed.exactDate}::date`);
  } else if (parsed.yearMonth) {
    parts.push(sql`rd.on_date::text LIKE ${`${parsed.yearMonth}-%`}`);
  }
  for (const token of parsed.tokens) {
    const pat = `%${escapeLikePattern(token)}%`;
    parts.push(
      sql`(v.name_en ILIKE ${pat} ESCAPE '\\' OR v.name_ja ILIKE ${pat} ESCAPE '\\' OR v.slug ILIKE ${pat} ESCAPE '\\' OR rd.slug ILIKE ${pat} ESCAPE '\\' OR rd.on_date::text ILIKE ${pat} ESCAPE '\\')`,
    );
  }

  if (parts.length === 0) {
    return sql`EXISTS (SELECT 1 FROM order_items oi JOIN race_days rd ON rd.id = oi.race_day_id WHERE oi.order_id = o.id AND rd.slug = ${parsed.raw})`;
  }
  const combined = sql.join(parts, sql` AND `);
  return sql`EXISTS (SELECT 1 FROM order_items oi JOIN race_days rd ON rd.id = oi.race_day_id JOIN venues v ON v.id = rd.venue_id WHERE oi.order_id = o.id AND (rd.slug = ${parsed.raw} OR (${combined})))`;
}
