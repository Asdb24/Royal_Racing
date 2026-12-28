import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const USER_AGENT = 'RoyalRacingDataCheck/1.0';
const MAX_CONCURRENCY = 4;
const MIN_HOST_GAP_MS = 1050;
const TIMEOUT_MS = 15_000;
const STRICT_403 = process.argv.includes('--strict-403');

const TARGET_FILES = ['horses.csv', 'jockeys.csv', 'venue-events.csv'];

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

function collectUrls(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const file of TARGET_FILES) {
    const full = path.join(DATA_DIR, file);
    if (!fs.existsSync(full)) {
      console.error(`Missing file: ${full}`);
      process.exit(1);
    }
    const text = fs.readFileSync(full, 'utf8');
    const rows = parseCsvRows(text);
    for (const row of rows) {
      const idx = row.headers.indexOf('source_url');
      if (idx === -1) {
        console.error(`${file}: missing source_url column`);
        process.exit(1);
      }
      const url = (row.values[idx] ?? '').trim();
      const ref = `${file}:${row.line}`;
      if (!url) {
        console.error(`${ref}: empty source_url`);
        process.exit(1);
      }
      const list = map.get(url);
      if (list) list.push(ref);
      else map.set(url, [ref]);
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

  await acquireHostSlot(hostname);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,*/*;q=0.5',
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
  console.log(`Checking ${entries.length} unique source URLs (max ${MAX_CONCURRENCY} concurrent, >=${MIN_HOST_GAP_MS}ms/host)...`);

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
  const broken = results.filter((r) => r.error !== null || (r.status !== null && r.status !== 403 && (r.status < 200 || r.status >= 300)));

  console.log('\n=== Link Check Summary ===');
  console.log(`2xx OK:  ${ok.length}`);
  console.log(`403:     ${forbidden.length}`);
  console.log(`Errors:  ${broken.length}`);

  if (forbidden.length > 0) {
    console.log('\n--- 403 Forbidden (verify in browser or replace source) ---');
    for (const r of forbidden) {
      console.log(`  ${r.url} <- ${r.refs.join(', ')}`);
    }
  }

  if (broken.length > 0) {
    console.error('\n--- Broken / Failed URLs ---');
    for (const r of broken) {
      const why = r.error ?? `HTTP ${r.status}`;
      console.error(`  [${why}] ${r.url} <- ${r.refs.join(', ')}`);
    }
    process.exit(1);
  }

  if (STRICT_403 && forbidden.length > 0) {
    process.exit(1);
  }
}

main();
