import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { listRaces } from './index';

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');
const NOW = new Date('2027-01-01T00:00:00Z');

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
}, 30_000);

describe('official Japanese race names and popular aliases', () => {
  it.each([
    ['tokyo-yushun', '東京優駿(日本ダービー)', ['東京優駿', '日本ダービー', 'ダービー', 'ﾀﾞｰﾋﾞｰ']],
    ['yushun-himba', '優駿牝馬(オークス)', ['優駿牝馬', 'オークス']],
    ['kyodo-news-hai', '共同通信杯(トキノミノル記念)', ['共同通信杯', 'トキノミノル記念']],
    ['yayoi-sho', '弥生賞ディープインパクト記念', ['弥生賞', 'ディープインパクト記念']],
    [
      'tokyo-sports-hai-nisai-stakes',
      '東京スポーツ杯2歳ステークス(東スポ杯)',
      ['東京スポーツ杯2歳ステークス', '東京スポーツ杯', '東スポ杯'],
    ],
    ['yomiuri-milers-cup', '読売マイラーズカップ', ['読売マイラーズカップ', 'マイラーズカップ']],
    [
      'kyoto-nisai-stakes',
      'ラジオNIKKEI杯京都2歳ステークス',
      ['ラジオNIKKEI杯京都2歳ステークス', '京都2歳ステークス'],
    ],
  ])('stores %s as %s and matches all aliases', async (slug, expectedNameJa, queries) => {
    for (const q of queries) {
      const res = await listRaces(db, { q, page: 1 }, { now: NOW });
      const hit = res.items.find((r) => r.slug === slug);
      expect(hit, `expected query "${q}" to match ${slug}`).toBeDefined();
      expect(hit?.nameJa).toBe(expectedNameJa);
    }
  });
});
