import fs from 'node:fs';
import path from 'node:path';
import { addError, loadCsv, type ValidationContext } from './csv-reader.ts';

const VALID_DATE_RULES = new Set(['', 'first-sat-may', 'day-before-first-sat-may', 'offset-from-anchor']);
const HTTP_URL_RE = /^https?:\/\/\S+$/;
const EXPECTED_HEADERS = ['slug', 'featured_rank', 'date_rule', 'anchor_slug', 'source_url'];

function collectSeasonSeriesSlugs(ctx: ValidationContext, dataDir: string): Set<string> {
  const slugs = new Set<string>();
  const seasonsRoot = path.join(dataDir, 'seasons');
  if (!fs.existsSync(seasonsRoot)) return slugs;
  for (const year of fs.readdirSync(seasonsRoot)) {
    const yearDir = path.join(seasonsRoot, year);
    if (!fs.statSync(yearDir).isDirectory()) continue;
    for (const file of fs.readdirSync(yearDir)) {
      if (!file.endsWith('.csv')) continue;
      const parsed = loadCsv(ctx, dataDir, path.join('seasons', year, file));
      for (const row of parsed?.rows ?? []) {
        const slug = row.fields.slug?.trim();
        if (slug) slugs.add(slug);
      }
    }
  }
  return slugs;
}

function checkAnchorCycles(ctx: ValidationContext, anchors: ReadonlyMap<string, string>): void {
  for (const start of anchors.keys()) {
    const seen = new Set<string>([start]);
    let cur = anchors.get(start);
    while (cur) {
      if (seen.has(cur)) {
        addError(ctx, 'race-series.csv', null, `anchor cycle involving "${cur}"`);
        break;
      }
      seen.add(cur);
      cur = anchors.get(cur);
    }
  }
}

export function validateRaceSeries(ctx: ValidationContext, dataDir: string): number {
  const fullPath = path.join(dataDir, 'race-series.csv');
  if (!fs.existsSync(fullPath)) return 0;
  const parsed = loadCsv(ctx, dataDir, 'race-series.csv', EXPECTED_HEADERS);
  if (!parsed) return 0;
  const seasonSlugs = collectSeasonSeriesSlugs(ctx, dataDir);
  const seenSlugs = new Set<string>();
  const seenRanks = new Set<number>();
  const anchors = new Map<string, string>();

  for (const { line, fields } of parsed.rows) {
    const slug = (fields.slug ?? '').trim();
    const rankRaw = (fields.featured_rank ?? '').trim();
    const rule = (fields.date_rule ?? '').trim();
    const anchor = (fields.anchor_slug ?? '').trim();
    const url = (fields.source_url ?? '').trim();

    if (!seasonSlugs.has(slug)) addError(ctx, 'race-series.csv', line, `unknown slug "${slug}"`);
    if (seenSlugs.has(slug)) addError(ctx, 'race-series.csv', line, `duplicate slug "${slug}"`);
    seenSlugs.add(slug);

    if (rankRaw !== '') {
      const rank = Number(rankRaw);
      if (!/^[1-9]\d*$/.test(rankRaw) || rank > 2_147_483_647) {
        addError(ctx, 'race-series.csv', line, `invalid featured_rank "${rankRaw}"`);
      } else if (seenRanks.has(rank)) {
        addError(ctx, 'race-series.csv', line, `duplicate featured_rank ${rank}`);
      } else {
        seenRanks.add(rank);
      }
    }

    if (!VALID_DATE_RULES.has(rule)) addError(ctx, 'race-series.csv', line, `invalid date_rule "${rule}"`);
    if (rule === 'offset-from-anchor') {
      if (!anchor) addError(ctx, 'race-series.csv', line, 'anchor_slug required for offset-from-anchor');
      else if (!seasonSlugs.has(anchor)) addError(ctx, 'race-series.csv', line, `unknown anchor_slug "${anchor}"`);
      else anchors.set(slug, anchor);
    } else if (anchor !== '') {
      addError(ctx, 'race-series.csv', line, 'anchor_slug must be empty unless date_rule=offset-from-anchor');
    }
    if (!HTTP_URL_RE.test(url)) addError(ctx, 'race-series.csv', line, `invalid source_url "${url}"`);
  }

  checkAnchorCycles(ctx, anchors);
  return parsed.rows.length;
}
