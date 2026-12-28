import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const CSV_FILE = path.resolve(process.cwd(), 'data', 'venue-events-us.csv');
const SHARDS_DIR = path.resolve(process.cwd(), 'scripts', 'data', 'us-history', 'data');
const USER_AGENT = 'RoyalRacingDataCheck/1.0';
const MAX_CONCURRENCY = 4;
const MIN_HOST_GAP_MS = 1050;
const TIMEOUT_MS = 15_000;
const STRICT_403 = process.argv.includes('--strict-403');

const BLOCKED_DOMAIN_RE =
  /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com|nyra\.com)(?:\/|$)/i;

interface UrlResult {
  url: string;
  status: number | null;
  finalUrl: string | null;
  error: string | null;
  refs: string[];
}

function parseCsvRows(text: string): Array<{ line: number; headers: string[]; values: string[] }> {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records: Array<{ line: number; values: string[] }> = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let line = 1;
  let startLine = 1;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (!(row.length === 1 && row[0] === '' && i === clean.length - 1)) {
        records.push({ line: startLine, values: row });
      }
      row = [];
      line++;
      startLine = line;
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push({ line: startLine, values: row });
  }
  if (records.length === 0) return [];
  const headers = records[0]!.values;
  return records.slice(1).map((r) => ({ line: r.line, headers, values: r.values }));
}

function addRef(map: Map<string, string[]>, url: string, ref: string): void {
  const trimmed = url.trim();
  if (!trimmed) return;
  const list = map.get(trimmed);
  if (list) list.push(ref);
  else map.set(trimmed, [ref]);
}

function collectUrls(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!fs.existsSync(CSV_FILE)) {
    console.error(`Missing file: ${CSV_FILE}`);
    process.exit(1);
  }
  const rows = parseCsvRows(fs.readFileSync(CSV_FILE, 'utf8'));
  for (const row of rows) {
    const idx = row.headers.indexOf('source_url');
    if (idx === -1) {
      console.error('venue-events-us.csv: missing source_url column');
      process.exit(1);
    }
    const url = (row.values[idx] ?? '').trim();
    if (!url) {
      console.error(`venue-events-us.csv:${row.line}: empty source_url`);
      process.exit(1);
    }
    addRef(map, url, `venue-events-us.csv:${row.line}`);
  }

  if (fs.existsSync(SHARDS_DIR)) {
    const files = fs.readdirSync(SHARDS_DIR).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(SHARDS_DIR, file), 'utf8')) as
        | Array<Record<string, unknown>>
        | { events?: Array<Record<string, unknown>> };
      const events = Array.isArray(raw) ? raw : (raw.events ?? []);
      for (const ev of events) {
        const second = typeof ev['second_source_url'] === 'string' ? ev['second_source_url'] : '';
        if (second.trim()) {
          addRef(map, second, `${file}:${String(ev['venue_slug'])}:${String(ev['year'])}:second`);
        }
      }
    }
  }
  return map;
}

const hostQueue = new Map<string, number>();

async function acquireHostSlot(hostname: string): Promise<void> {
  const now = Date.now();
  const nextAllowed = hostQueue.get(hostname) ?? now;
  const scheduled = Math.max(now, nextAllowed);
  hostQueue.set(hostname, scheduled + MIN_HOST_GAP_MS);
  const delay = scheduled - now;
  if (delay > 0) await sleep(delay);
}

async function checkUrl(url: string, refs: string[]): Promise<UrlResult> {
  let hostname = '';
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return { url, status: null, finalUrl: null, error: 'Invalid URL', refs };
  }

  if (BLOCKED_DOMAIN_RE.test(url)) {
    return { url, status: 403, finalUrl: null, error: 'Blocked domain (skipped without fetching)', refs };
  }

  await acquireHostSlot(hostname);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.5',
      },
      signal: controller.signal,
    });
    const status = res.status;
    const finalUrl = res.url;
    await res.body?.cancel().catch(() => {});
    return { url, status, finalUrl, error: null, refs };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { url, status: null, finalUrl: null, error: msg, refs };
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const urlMap = collectUrls();
  const entries = Array.from(urlMap.entries());
  console.log(
    `Checking ${entries.length} unique URLs (max ${MAX_CONCURRENCY} concurrent, >=${MIN_HOST_GAP_MS}ms/host)...`,
  );

  const results: UrlResult[] = new Array(entries.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = cursor++;
      if (idx >= entries.length) return;
      const [url, refs] = entries[idx]!;
      const res = await checkUrl(url, refs);
      results[idx] = res;
      const label = res.error ? `ERR (${res.error})` : String(res.status);
      if (res.status === null || res.status < 200 || res.status >= 300) {
        console.log(`  [${label}] ${url}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENCY, entries.length) }, () => worker()));

  const ok = results.filter((r) => r.status !== null && r.status >= 200 && r.status < 300);
  const forbidden = results.filter((r) => r.status === 403);
  const broken = results.filter(
    (r) => r.error !== null || (r.status !== null && r.status !== 403 && (r.status < 200 || r.status >= 300)),
  );

  console.log('\n=== US History Link Check Summary ===');
  console.log(`Total unique URLs: ${entries.length}`);
  console.log(`2xx OK:            ${ok.length}`);
  console.log(`403:               ${forbidden.length}`);
  console.log(`Errors:            ${broken.length}`);

  if (forbidden.length > 0) {
    console.log('\n--- 403 Forbidden (replace source) ---');
    for (const r of forbidden) {
      console.log(`  ${r.url} <- ${r.refs.slice(0, 5).join(', ')}`);
    }
  }

  if (broken.length > 0) {
    console.error('\n--- Broken / Failed URLs ---');
    for (const r of broken) {
      const why = r.error ?? `HTTP ${r.status}`;
      console.error(`  [${why}] ${r.url} <- ${r.refs.slice(0, 5).join(', ')}`);
    }
    process.exit(1);
  }

  if (STRICT_403 && forbidden.length > 0) {
    process.exit(1);
  }
}

main();
