import fs from 'node:fs';
import path from 'node:path';
import { sameIsoWeekday, stringifyCsv, toSlug } from './csv.ts';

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

const SOURCE_URL = 'https://www.jra.go.jp/keiba/program/2027/pdf/listed.pdf';

const VENUE_JA_TO_SLUG: Record<string, string> = {
  札幌: 'sapporo',
  函館: 'hakodate',
  福島: 'fukushima',
  新潟: 'niigata',
  東京: 'tokyo',
  中山: 'nakayama',
  中京: 'chukyo',
  京都: 'kyoto',
  阪神: 'hanshin',
  小倉: 'kokura',
};

/**
 * Official English / Modified Hepburn (ASCII, no macrons) names for all 62
 * main-table Listed races in JRA's 2027 listed.pdf.
 * Sponsor prefix ウッドバイン競馬場賞 (Woodbine Racetrack Sho) dropped from
 * Paradise Stakes per brief policy.
 */
const LISTED_NAME_EN: Record<string, string> = {
  アイビーステークス: 'Ivy Stakes',
  萩ステークス: 'Hagi Stakes',
  ジュニアカップ: 'Junior Cup',
  紅梅ステークス: 'Kobai Stakes',
  若駒ステークス: 'Wakagoma Stakes',
  クロッカスステークス: 'Crocus Stakes',
  エルフィンステークス: 'Elfin Stakes',
  すみれステークス: 'Sumire Stakes',
  ヒヤシンスステークス: 'Hyacinth Stakes',
  マーガレットステークス: 'Marguerite Stakes',
  アネモネステークス: 'Anemone Stakes',
  若葉ステークス: 'Wakaba Stakes',
  忘れな草賞: 'Wasurenagusa Sho',
  スイートピーステークス: 'Sweetpea Stakes',
  プリンシパルステークス: 'Principal Stakes',
  橘ステークス: 'Tachibana Stakes',
  鳳雛ステークス: 'Hosu Stakes',
  白百合ステークス: 'Shirayuri Stakes',
  淀短距離ステークス: 'Yodo Tankyori Stakes',
  ニューイヤーステークス: 'New Year Stakes',
  すばるステークス: 'Subaru Stakes',
  白富士ステークス: 'Shirafuji Stakes',
  洛陽ステークス: 'Rakuyo Stakes',
  仁川ステークス: 'Nigawa Stakes',
  大阪城ステークス: 'Osaka-jo Stakes',
  コーラルステークス: 'Coral Stakes',
  東風ステークス: 'Kochi Stakes',
  六甲ステークス: 'Rokko Stakes',
  春雷ステークス: 'Shunrai Stakes',
  福島民報杯: 'Fukushima Mimpo Hai',
  京葉ステークス: 'Keiyo Stakes',
  オアシスステークス: 'Oasis Stakes',
  ブリリアントステークス: 'Brilliant Stakes',
  メトロポリタンステークス: 'Metropolitan Stakes',
  谷川岳ステークス: 'Tanigawadake Stakes',
  栗東ステークス: 'Ritto Stakes',
  都大路ステークス: 'Miyakooji Stakes',
  安土城ステークス: 'Azuchijo Stakes',
  ウッドバイン競馬場賞パラダイスステークス: 'Paradise Stakes',
  大沼ステークス: 'Onuma Stakes',
  札幌日経賞: 'Sapporo Nikkei Sho',
  名鉄杯: 'Meitetsu Hai',
  朱鷺ステークス: 'Toki Stakes',
  ＢＳＮ賞: 'BSN Sho',
  エニフステークス: 'Enif Stakes',
  ポートアイランドステークス: 'Port Island Stakes',
  グリーンチャンネルカップ: 'Green Channel Cup',
  オパールステークス: 'Opal Stakes',
  オクトーバーステークス: 'October Stakes',
  ブラジルカップ: 'Brazil Cup',
  新潟牝馬ステークス: 'Niigata Himba Stakes',
  カシオペアステークス: 'Cassiopeia Stakes',
  ルミエールオータムダッシュ: 'Lumiere Autumn Dash',
  まほろばステークス: 'Mahoroba Stakes',
  アンドロメダステークス: 'Andromeda Stakes',
  オーロカップ: 'Oro Cup',
  福島民友カップ: 'Fukushima Minyu Cup',
  ラピスラズリステークス: 'Lapis Lazuli Stakes',
  リゲルステークス: 'Rigel Stakes',
  師走ステークス: 'Shiwasu Stakes',
  ディセンバーステークス: 'December Stakes',
  ベテルギウスステークス: 'Betelgeuse Stakes',
};

const txtPath =
  process.argv[2] ??
  'sources/jra-listed-2027.txt';

const rawText = fs.readFileSync(txtPath, 'utf8');
const lines = rawText.split(/\r?\n/);

const rows: Record<string, string>[] = [];
let ageGroup: '2yo' | '3yo' | '3up' = '2yo';

for (let i = 0; i < lines.length; i++) {
  const line = lines[i]!;
  // Stop before the two pending-application tables at the bottom of the PDF.
  if (line.includes('リステッド格付申請中') || line.includes('ＧⅢ昇格申請中')) {
    break;
  }

  // Track age section transitions from the vertical age column labels.
  if (/^２\s+/.test(line.trim())) ageGroup = '2yo';
  else if (/^ジュニアカップ/.test(line.trim())) ageGroup = '3yo';
  else if (/^淀短距離ステークス/.test(line.trim())) ageGroup = '3up';

  const m = /^(.+?)\s+(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)\s+(\d{1,2})月(\d{1,2})日\s+\d+節\s+([\d,]+)\s+(芝|ダ)/.exec(
    line.trim(),
  );
  if (!m) continue;

  let nameField = m[1]!.trim();
  const venueJa = m[2]!;
  const month = Number(m[3]!);
  const day = Number(m[4]!);
  const distance_m = m[5]!.replaceAll(',', '');
  const surface = m[6] === '芝' ? 'turf' : 'dirt';

  // Strip vertical age-column label fragments that share the row line.
  nameField = nameField.replace(/^(?:２|３|歳|（４）|以|上)\s+/, '').trim();
  // Handle 大沼ステークス where pdftotext places the name on the next non-empty line.
  if (nameField === '' || nameField === '（４）') {
    let nextIdx = i + 1;
    while (nextIdx < lines.length && lines[nextIdx]!.trim() === '') nextIdx++;
    const nextLine = (lines[nextIdx] ?? '').trim();
    const nextMatch = /^(?:歳\s+)?(\S+)$/.exec(nextLine);
    if (!nextMatch) {
      throw new Error(`Could not resolve wrapped race name after line ${i + 1}: ${line}`);
    }
    nameField = nextMatch[1]!;
  }

  if (nameField.includes('キャピタル')) {
    throw new Error(`Unexpected Capital Stakes inside main Listed table: ${nameField}`);
  }

  const venue_slug = VENUE_JA_TO_SLUG[venueJa];
  if (!venue_slug) throw new Error(`Unknown venue: ${venueJa}`);

  const name_en = LISTED_NAME_EN[nameField];
  if (!name_en) throw new Error(`Missing English name mapping for: ${nameField}`);

  // Per PDF footnote: summer & autumn races currently carry 2026 dates.
  // That covers both 2yo races (Oct) and all 3(4)yo+ races from June onward.
  const isSummerAutumn2026 = ageGroup === '2yo' || month >= 6;
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const on_date = isSummerAutumn2026
    ? sameIsoWeekday(`2026-${mm}-${dd}`, 2027)
    : `2027-${mm}-${dd}`;
  const date_status = isSummerAutumn2026 ? 'tentative' : 'confirmed';

  rows.push({
    slug: toSlug(name_en),
    name_en,
    name_ja: nameField,
    venue_slug,
    on_date,
    date_status,
    grade: 'L',
    pending_grade: '',
    surface,
    distance_m,
    obstacle: 'false',
    start_local: '',
    source_url: SOURCE_URL,
  });
}

if (rows.length !== 62) {
  console.error(`Expected 62 main-table Listed races, parsed ${rows.length}`);
  process.exit(1);
}

rows.sort((a, b) => a.on_date!.localeCompare(b.on_date!) || a.slug!.localeCompare(b.slug!));

const outPath = path.resolve('data/seasons/2027/jra-listed.csv');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, stringifyCsv(HEADERS, rows), 'utf8');

const confirmed = rows.filter((r) => r.date_status === 'confirmed').length;
const tentative = rows.filter((r) => r.date_status === 'tentative').length;
console.log(`Wrote ${rows.length} rows to ${outPath} (confirmed=${confirmed}, tentative=${tentative})`);
