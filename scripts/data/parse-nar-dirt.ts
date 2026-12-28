import fs from 'node:fs';
import path from 'node:path';
import { stringifyCsv, toSlug } from './csv.ts';

const HEADERS = [
  'slug',
  'name_en',
  'name_ja',
  'venue_slug',
  'on_date',
  'date_status',
  'grade',
  'pending_grade',
  'surface',
  'distance_m',
  'obstacle',
  'start_local',
  'source_url',
] as const;

const SOURCE_URL = 'https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf';

const VENUE_JA_TO_SLUG: Record<string, string> = {
  門別: 'monbetsu',
  盛岡: 'morioka',
  水沢: 'mizusawa',
  浦和: 'urawa',
  船橋: 'funabashi',
  大井: 'oi',
  川崎: 'kawasaki',
  金沢: 'kanazawa',
  笠松: 'kasamatsu',
  名古屋: 'nagoya',
  園田: 'sonoda',
  姫路: 'himeji',
  高知: 'kochi',
  佐賀: 'saga',
  帯広: 'obihiro',
};

/**
 * Official English / Modified Hepburn (ASCII, no macrons) names for all 46
 * graded NAR inter-association dirt races in kouryu.pdf (2027).
 */
const NAR_NAME_EN: Record<string, string> = {
  エーデルワイス賞: 'Edelweiss Sho',
  ＪＢＣ２歳優駿: 'JBC Nisai Yushun',
  ジャパンジュニアグランプリ: 'Japan Junior Grand Prix',
  全日本２歳優駿: 'Zen-Nippon Nisai Yushun',
  ブルーバードカップ: 'Bluebird Cup',
  雲取賞: 'Kumotori Sho',
  京浜盃: 'Keihin Hai',
  羽田盃: 'Haneda Hai',
  兵庫チャンピオンシップ: 'Hyogo Championship',
  東京ダービー: 'Tokyo Derby',
  関東オークス: 'Kanto Oaks',
  北海道スプリントカップ: 'Hokkaido Sprint Cup',
  不来方賞: 'Kozukata Sho',
  マリーンカップ: 'Marine Cup',
  ジャパンダートクラシック: 'Japan Dirt Classic',
  クイーン賞: 'Queen Sho',
  佐賀記念: 'Saga Kinen',
  かきつばた記念: 'Kakitsubata Kinen',
  ダイオライト記念: 'Diolite Kinen',
  黒船賞: 'Kurofune Sho',
  川崎記念: 'Kawasaki Kinen',
  兵庫女王盃: 'Hyogo Joohai',
  東京スプリント: 'Tokyo Sprint',
  名古屋グランプリ: 'Nagoya Grand Prix',
  かしわ記念: 'Kashiwa Kinen',
  エンプレス杯: 'Empress Hai',
  さきたま杯: 'Sakitama Hai',
  帝王賞: 'Teio Sho',
  スパーキングレディーカップ: 'Sparking Lady Cup',
  マーキュリーカップ: 'Mercury Cup',
  クラスターカップ: 'Cluster Cup',
  ブリーダーズゴールドカップ: "Breeders' Gold Cup",
  サマーチャンピオン: 'Summer Champion',
  白山大賞典: 'Hakusan Daishoten',
  オーバルスプリント: 'Oval Sprint',
  日本テレビ盃: 'Nippon TV Hai',
  レディスプレリュード: 'Ladies Prelude',
  東京盃: 'Tokyo Hai',
  マイルチャンピオンシップ南部杯: 'Mile Championship Nambu Hai',
  ＪＢＣレディスクラシック: "JBC Ladies' Classic",
  ＪＢＣスプリント: 'JBC Sprint',
  ＪＢＣクラシック: 'JBC Classic',
  浦和記念: 'Urawa Kinen',
  ゴールドトロフィー: 'Gold Trophy',
  名古屋大賞典: 'Nagoya Daishoten',
  東京大賞典: 'Tokyo Daishoten',
};

const GRADE_MAP: Record<string, string> = {
  Ⅰ: 'G1',
  Ⅱ: 'G2',
  Ⅲ: 'G3',
};

const txtPath =
  process.argv[2] ??
  'sources/nar-kouryu-2027.txt';

const lines = fs.readFileSync(txtPath, 'utf8').split(/\r?\n/);
const rows: Record<string, string>[] = [];
const skippedUngraded: string[] = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i]!.trim();
  const dateMatch = /^(\d{1,2})月\s+(\d{1,2})日\s+[（(][^）)]+[）)]\s+(.+)$/.exec(line);
  if (!dateMatch) continue;

  const month = Number(dateMatch[1]!);
  const day = Number(dateMatch[2]!);
  const rest = dateMatch[3]!;

  // Normal single-line row vs wrapped multi-line row (Japan Junior Grand Prix).
  let detailMatch = /^(\S+)(?:\s+[^ⅠⅡⅢ-]+?)?\s+(Ⅰ|Ⅱ|Ⅲ|-)\s+([\d,]+)m\s+(.+)$/.exec(rest);
  let nameJa: string;
  if (detailMatch) {
    nameJa = detailMatch[1]!.trim();
  } else {
    // Handle wrapped row where grade, distance, and venue appear on the next non-empty line.
    const namePart = /^(\S+)/.exec(rest)?.[1];
    let nextIdx = i + 1;
    while (nextIdx < lines.length && lines[nextIdx]!.trim() === '') nextIdx++;
    const nextLine = (lines[nextIdx] ?? '').trim();
    const wrapMatch = /^(Ⅰ|Ⅱ|Ⅲ|-)\s+([\d,]+)m\s+(.+)$/.exec(nextLine);
    if (!namePart || !wrapMatch) {
      throw new Error(`Could not parse NAR row at line ${i + 1}: ${line}`);
    }
    nameJa = namePart.trim();
    detailMatch = [nextLine, nameJa, wrapMatch[1]!, wrapMatch[2]!, wrapMatch[3]!] as unknown as RegExpExecArray;
  }

  const gradeRaw = detailMatch[2]!;
  if (gradeRaw === '-') {
    skippedUngraded.push(nameJa);
    continue;
  }
  const grade = GRADE_MAP[gradeRaw];
  if (!grade) throw new Error(`Unknown NAR grade: ${gradeRaw} on ${nameJa}`);

  const distance_m = detailMatch[3]!.replaceAll(',', '');
  const venueJa = detailMatch[4]!.replace(/\s+/g, '').trim();
  const venue_slug = VENUE_JA_TO_SLUG[venueJa];
  if (!venue_slug) throw new Error(`Unknown NAR venue: ${venueJa} on ${nameJa}`);

  const name_en = NAR_NAME_EN[nameJa];
  if (!name_en) throw new Error(`Missing English name mapping for NAR race: ${nameJa}`);

  const on_date = `2027-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  rows.push({
    slug: toSlug(name_en),
    name_en,
    name_ja: nameJa,
    venue_slug,
    on_date,
    date_status: 'confirmed',
    grade,
    pending_grade: '',
    surface: 'dirt',
    distance_m,
    obstacle: 'false',
    start_local: '',
    source_url: SOURCE_URL,
  });
}

rows.sort((a, b) => a.on_date!.localeCompare(b.on_date!) || a.slug!.localeCompare(b.slug!));

const outPath = path.resolve('data/seasons/2027/nar-dirt.csv');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, stringifyCsv(HEADERS, rows), 'utf8');

const counts: Record<string, number> = {};
for (const r of rows) counts[r.grade!] = (counts[r.grade!] ?? 0) + 1;
console.log(`Wrote ${rows.length} rows to ${outPath}`);
console.log('Grades:', counts);
console.log('Skipped ungraded:', skippedUngraded);
