import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP_URL_RE = /^https?:\/\/[^/\s]+\.[^/\s]+/;

interface MeetRow {
  venue_slug: string;
  meet_start: string;
  meet_end: string;
  source_url: string;
}

interface RaceRow {
  slug: string;
  venue_slug: string;
  on_date: string;
  date_status: string;
}

function loadCsv<T>(relPath: string): { headers: string[]; rows: T[] } {
  const text = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const records = parse(text, { bom: false, columns: false, skip_empty_lines: true }) as string[][];
  const headers = records[0] ?? [];
  const rows = records.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? '';
    });
    return obj as T;
  });
  return { headers, rows };
}

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

describe('scripts/data/meets-2027.csv contract and US race bounds', () => {
  const { headers: meetHeaders, rows: meetRows } = loadCsv<MeetRow>('scripts/data/meets-2027.csv');
  const usRaces = [
    ...loadCsv<RaceRow>('data/seasons/2027/us-graded.csv').rows,
    ...loadCsv<RaceRow>('data/seasons/2027/us-listed.csv').rows,
  ];

  it('has exact headers and valid row shapes for all 34 US venues with 2027 races', () => {
    expect(meetHeaders).toEqual(['venue_slug', 'meet_start', 'meet_end', 'source_url']);
    const raceVenues = new Set(usRaces.map((r) => r.venue_slug));
    const meetVenues = new Set(meetRows.map((r) => r.venue_slug));
    expect([...raceVenues].sort()).toEqual([...meetVenues].sort());

    for (const row of meetRows) {
      const isEmpty = row.meet_start === '' && row.meet_end === '' && row.source_url === '';
      if (isEmpty) continue;
      expect(isValidDate(row.meet_start), `${row.venue_slug} meet_start=${row.meet_start}`).toBe(true);
      expect(isValidDate(row.meet_end), `${row.venue_slug} meet_end=${row.meet_end}`).toBe(true);
      expect(row.meet_start <= row.meet_end, `${row.venue_slug} range order`).toBe(true);
      expect(HTTP_URL_RE.test(row.source_url), `${row.venue_slug} url=${row.source_url}`).toBe(true);
    }
  });

  it('keeps every 2027 US race inside its venue known full-year meet windows', () => {
    const windowsByVenue = new Map<string, Array<{ start: string; end: string }>>();
    const partialOrUnknownVenues = new Set<string>();

    for (const row of meetRows) {
      if (row.meet_start === '' && row.meet_end === '' && row.source_url === '') {
        partialOrUnknownVenues.add(row.venue_slug);
        continue;
      }
      const list = windowsByVenue.get(row.venue_slug) ?? [];
      list.push({ start: row.meet_start, end: row.meet_end });
      windowsByVenue.set(row.venue_slug, list);
    }

    const outOfMeet: string[] = [];
    for (const race of usRaces) {
      if (partialOrUnknownVenues.has(race.venue_slug)) continue;
      const windows = windowsByVenue.get(race.venue_slug) ?? [];
      const inside = windows.some((w) => race.on_date >= w.start && race.on_date <= w.end);
      if (!inside) {
        outOfMeet.push(`${race.venue_slug}:${race.slug}@${race.on_date}`);
      }
    }
    expect(outOfMeet).toEqual([]);
  });

  it('preserves longacres-mile-stakes on 2027-08-15 and beverly-d-stakes on 2027-07-31', () => {
    const bySlug = new Map(usRaces.map((r) => [r.slug, r]));
    expect(bySlug.get('longacres-mile-stakes')?.on_date).toBe('2027-08-15');
    expect(bySlug.get('beverly-d-stakes')?.on_date).toBe('2027-07-31');
  });
});
