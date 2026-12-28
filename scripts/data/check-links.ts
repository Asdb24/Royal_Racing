import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createContext, loadCsv } from './validators/csv-reader.ts';
import { BLOCKED_DOMAIN_RE, isHomepageUrl } from './validators/source-url.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const USER_AGENT = 'RoyalRacingDataCheck/1.0';
const MAX_CONCURRENCY = 4;
const MIN_HOST_GAP_MS = 1050;
const TIMEOUT_MS = 15_000;
const STRICT_403 = process.argv.includes('--strict-403');

const DEFAULT_FILES = [
  'horses.csv',
  'jockeys.csv',
  'venue-events.csv',
  'venue-events-us.csv',
  'venues.csv',
  'seasons/2027/jra-graded.csv',
  'seasons/2027/jra-listed.csv',
  'seasons/2027/nar-dirt.csv',
  'seasons/2027/us-graded.csv',
  'seasons/2027/us-listed.csv',
];

interface UrlResult {
  url: string;
  status: number | null;
  error: string | null;
  refs: string[];
}

function resolveTargetFiles(): string[] {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  return args.length > 0 ? args : DEFAULT_FILES;
}

function collectUrls(files: string[]): { urls: Map<string, string[]>; homepages: string[] } {
  const urls = new Map<string, string[]>();
  const homepages: string[] = [];
  const ctx = createContext();

  for (const file of files) {
    const csv = loadCsv(ctx, DATA_DIR, file);
    if (!csv) continue;
    if (!csv.headers.includes('source_url')) {
      console.error(`${file}: missing source_url column`);
      process.exit(1);
    }
    for (const { line, fields } of csv.rows) {
      const url = (fields['source_url'] ?? '').trim();
      const ref = `${file}:${line}`;
      if (!url) {
        console.error(`${ref}: empty source_url`);
        process.exit(1);
      }
      if (isHomepageUrl(url)) homepages.push(`${ref} -> ${url}`);
      const list = urls.get(url);
      if (list) list.push(ref);
      else urls.set(url, [ref]);
    }
  }
  if (ctx.errors.length > 0) {
    for (const err of ctx.errors) console.error(err);
    process.exit(1);
  }
  return { urls, homepages };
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
    return { url, status: null, error: 'Invalid URL', refs };
  }
  if (BLOCKED_DOMAIN_RE.test(url)) {
    return { url, status: 403, error: 'Blocked domain (skipped without fetching)', refs };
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
    await res.body?.cancel().catch(() => {});
    return { url, status, error: null, refs };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { url, status: null, error: msg, refs };
  } finally {
    clearTimeout(timer);
  }
}

function reportResults(results: UrlResult[], homepages: string[]): void {
  const ok = results.filter((r) => r.status !== null && r.status >= 200 && r.status < 300);
  const forbidden = results.filter((r) => r.status === 403);
  const broken = results.filter(
    (r) => r.error !== null || (r.status !== null && r.status !== 403 && (r.status < 200 || r.status >= 300)),
  );
  console.log('\n=== Unified Link Check Summary ===');
  console.log(`2xx OK:    ${ok.length}`);
  console.log(`403:       ${forbidden.length}`);
  console.log(`Errors:    ${broken.length}`);
  console.log(`Homepages: ${homepages.length}`);

  if (homepages.length > 0) {
    console.log('\n--- Bare Homepage URLs ---');
    for (const h of homepages) console.log(`  ${h}`);
  }
  if (forbidden.length > 0) {
    console.log('\n--- 403 Forbidden (verify or replace source) ---');
    for (const r of forbidden) console.log(`  ${r.url} <- ${r.refs.slice(0, 5).join(', ')}`);
  }
  if (broken.length > 0) {
    console.error('\n--- Broken / Failed URLs ---');
    for (const r of broken) console.error(`  [${r.error ?? `HTTP ${r.status}`}] ${r.url} <- ${r.refs.slice(0, 5).join(', ')}`);
    process.exit(1);
  }
  if ((STRICT_403 && forbidden.length > 0) || homepages.length > 0) process.exit(1);
}

async function main(): Promise<void> {
  const files = resolveTargetFiles();
  const { urls, homepages } = collectUrls(files);
  const entries = Array.from(urls.entries());
  console.log(`Checking ${entries.length} unique URLs from ${files.length} CSV file(s)...`);

  const results: UrlResult[] = new Array(entries.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const idx = cursor++;
      if (idx >= entries.length) return;
      const [url, refs] = entries[idx]!;
      results[idx] = await checkUrl(url, refs);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENCY, entries.length) }, worker));
  reportResults(results, homepages);
}

main();
