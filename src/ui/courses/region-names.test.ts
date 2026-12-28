import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readCsv } from '@/importer/csv';
import { formatRegion, formatVenueLocation, JA_REGION_NAMES } from './region-names';

const japaneseScriptRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
const asciiLetterRe = /[A-Za-z]/;

const venueRegionRowSchema = z.object({
  region: z.string(),
  country: z.string(),
}).passthrough();

describe('JA_REGION_NAMES completeness (item 8)', () => {
  it('covers every distinct region in data/venues.csv with Japanese names', () => {
    const csvPath = path.resolve(process.cwd(), 'data', 'venues.csv');
    const rows = readCsv(readFileSync(csvPath, 'utf8'), venueRegionRowSchema, 'venues.csv');
    const distinctRegions = [...new Set(rows.map((r) => r.region.trim()).filter(Boolean))].sort();

    expect(distinctRegions.length).toBeGreaterThanOrEqual(50);

    const missing = distinctRegions.filter((region) => !JA_REGION_NAMES[region]);
    expect(missing, `Missing Japanese region names: ${missing.join(', ')}`).toEqual([]);

    for (const region of distinctRegions) {
      const jaName = JA_REGION_NAMES[region]!;
      expect(jaName.trim().length, `empty name for ${region}`).toBeGreaterThan(0);
      expect(japaneseScriptRe.test(jaName), `non-Japanese name for ${region}: ${jaName}`).toBe(true);
      expect(asciiLetterRe.test(jaName), `ASCII letter left in ${region}: ${jaName}`).toBe(false);
    }
  });

  it('maps key Japanese prefectures and US states accurately', () => {
    expect(formatRegion('Tokyo', 'ja')).toBe('東京都');
    expect(formatRegion('Kyoto', 'ja')).toBe('京都府');
    expect(formatRegion('Hokkaido', 'ja')).toBe('北海道');
    expect(formatRegion('Hyogo', 'ja')).toBe('兵庫県');
    expect(formatRegion('Kentucky', 'ja')).toBe('ケンタッキー州');
    expect(formatRegion('New York', 'ja')).toBe('ニューヨーク州');
    expect(formatRegion('Tokyo', 'en')).toBe('Tokyo');
    expect(formatRegion('Kentucky', 'vi')).toBe('Kentucky');
    expect(formatVenueLocation('Tokyo', '日本', 'ja')).toBe('東京都、日本');
    expect(formatVenueLocation('Kentucky', 'アメリカ', 'ja')).toBe('ケンタッキー州、アメリカ');
    expect(formatVenueLocation('Tokyo', 'Japan', 'en')).toBe('Tokyo, Japan');
  });
});
