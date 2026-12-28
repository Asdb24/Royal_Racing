import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CLI_PATH = path.resolve('scripts/data/check-sourced.mjs');

const HEADERS = [
  'slug',
  'name_en',
  'name_ja',
  'venue_slug',
  'on_date',
  'date_status',
  'grade',
  'pending_grade',
  'local_grade',
  'surface',
  'distance_m',
  'obstacle',
  'start_local',
  'source_url',
];

const URLS = {
  jra: 'https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf',
  nagoya: 'https://www.nagoyakeiba.com/info/program/gradedrace/index.html',
  iwate: 'https://www.iwatekeiba.or.jp/race/pattern-race/',
  kanazawa: 'https://www.kanazawakeiba.com/race/page-35300/',
  hokkaido: 'https://www.hokkaidokeiba.net/racedata/g_race/',
  banei: 'https://www.banei-keiba.or.jp/race_grade.php',
  baneiR8: 'https://www.banei-keiba.or.jp/data/pdf/jyusyou_r8.pdf',
  sonoda: 'https://www.sonoda-himeji.jp/race/grade/',
  usta: 'https://www.ustrotting.com/the-grand-circuit/index.cfm',
  redmile: 'https://ustrottingnews.com/the-red-mile-announces-2026-grand-circuit-schedule-featuring-134th-kentucky-futurity/',
  meadowlands: 'https://standardbredcanada.ca/extract/425481/printable/print',
};

function jpEastFixtureFiles() {
  return {
    'jra.txt': [
      `SOURCE: ${URLS.jra}`,
      'READ: 2026-12-28',
      '',
      '2027年度地方競馬ダート主要競走一覧',
      '5月  27日  (木) オグリキャップ記念（ＪＲＡオープン交流競走） - 1,400m 笠　松',
    ].join('\n'),
    'iwate.txt': [
      `SOURCE: ${URLS.iwate}`,
      'READ: 2026-12-28',
      '',
      '▽11回水沢／2025年度',
      '3/8(日) | 重 第51回 スプリングカップ M2 ダ1400ｍ |',
      '▽11回水沢／2027年',
      '3/7(日) | 3/8(月) | 重 第52回 スプリングカップ M2 3歳 ダ1400ｍ |',
    ].join('\n'),
    'hokkaido.txt': [
      `SOURCE: ${URLS.hokkaido}`,
      'READ: 2026-12-28',
      '',
      '令和8年度',
      '11月3日 | 北海道２歳スプリント |',
    ].join('\n'),
    'banei.txt': [
      `SOURCE: ${URLS.banei}`,
      'READ: 2026-12-28',
      '',
      '第28回ヤングチャンピオンシップ(BG2)',
      '12 月 29 日（火）',
      '第49回帯広記念(BG1)',
      '1 月 2 日（土）',
      '令和8年度 重賞スケジュール',
    ].join('\n'),
    'banei-r8.txt': [
      `SOURCE: ${URLS.baneiR8}`,
      'READ: 2026-12-28',
      '',
      '                令和 8 年度 重賞競走等実施計画',
      '                      ばんえい十勝',
      '2    2   ４．２６  第20回                      ＢＧ ２   ４歳   以  上選   抜    別　定　４',
      '                      オッズパーク杯',
      '                      カーネーション                   ３   歳    以   上',
      '3    2   ５．１０  第19回                      ＢＧ ３                     別定3－a',
      '                      カ      ッ      プ           牝  馬  オー   プ  ン',
      '22   2   １．３１  第37回   ヒロインズカ      ップ     ＢＧ １                     別定2－b',
      '25   2   ３．１４  第58回   イ  レネ   ー  記  念    ＢＧ １   ３歳   オ  ー  プ  ン   定　　　量',
      '25   6   ３．２１  第59回   ば  ん  えい   記  念    ＢＧ １   ４歳以上オープン          定　　　量',
    ].join('\n'),
  };
}

function jpWestFixtureFiles() {
  return {
    'nagoya.txt': [
      `SOURCE: ${URLS.nagoya}`,
      'READ: 2026-12-28',
      '',
      '令和8年度（2026年度）名古屋競馬重賞競走等予定',
      '4月7日 | 火 | 第66回東海桜花賞 | ＳＰⅠ | ４歳以上 | 2100 |',
      '1月5日 | 火 | 第30回名古屋記念 | ＳＰⅠ | ４歳以上 | 1700 |',
    ].join('\n'),
    'kanazawa.txt': [
      `SOURCE: ${URLS.kanazawa}`,
      'READ: 2026-12-28',
      '',
      '令和8（2026）年度',
      '11/29（日） 第8回 徽軫(ことじ)賞 1,400',
      '7/26（日） 第2回 能登復興祈念',
      '百万石かがやきナイター賞 1,400',
      '2027/3/18（木） 2027年 金沢競馬開幕記念 1,500',
    ].join('\n'),
    'sonoda.txt': [
      `SOURCE: ${URLS.sonoda}`,
      'READ: 2026-12-28',
      '',
      '2027/01/02 展望',
      '第69回 新春賞 サラブレッド系4歳以上 1870m',
      '2026/10/30',
      '第23回 兵庫クイーンカップ サラブレッド系3歳以上牝馬 1870m',
    ].join('\n'),
  };
}

function usFixtureFiles() {
  return {
    'usta.txt': [
      `SOURCE: ${URLS.usta}`,
      'READ: 2026-12-28',
      '',
      '11/5/26 | DD | G3 | Matron (2yos) (Top $)',
      '11/14/26 | M | G1 | FanDuel Championships (AOP/AOT)',
      '11/14/26 | M | G2 | FanDuel Championships (AMP/AMT)',
      '11/14/26 | M | G1 | Governor\'s Cup (Top $)',
    ].join('\n'),
    'redmile.txt': [
      `SOURCE: ${URLS.redmile}`,
      'READ: 2026-12-28',
      '',
      '2026 Grand Circuit Schedule',
      'Thursday, October 1',
      'Bluegrass Stakes – 2-Year-Old Colt Trot',
      'Saturday, October 10',
      'Allerage Open Pace',
    ].join('\n'),
    'meadowlands.txt': [
      `SOURCE: ${URLS.meadowlands}`,
      'READ: 2026-12-28',
      '',
      'The Meadowlands released its full stakes schedule for the 2026 harness racing season.',
      'On Saturday, July 11, featuring the Meadowlands Pace final, and both Haughton Memorials (Dorothy and William R.).',
      'Friday, Aug. 28 – NJSDF finals (three-year-old colt & filly trotters)',
      'Saturday, July 4 – Crawford Farms, Graduate finals, along with Reynolds Stakes.',
      'Friday, Sept. 11 – Girl Power (aged mare trot).',
    ].join('\n'),
  };
}

function createFixtureSources() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-test-'));
  const files = { ...jpEastFixtureFiles(), ...jpWestFixtureFiles(), ...usFixtureFiles() };
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), `${content}\n`, 'utf8');
  }
  return dir;
}

function makeCsv(dir, fileName, rows) {
  const escapeCell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [HEADERS.join(',')];
  for (const row of rows) {
    lines.push(HEADERS.map((h) => escapeCell(row[h] ?? '')).join(','));
  }
  const fullPath = path.join(dir, fileName);
  fs.writeFileSync(fullPath, `${lines.join('\n')}\n`, 'utf8');
  return fullPath;
}

function rowBase(overrides) {
  return {
    slug: 'sample-race',
    name_en: 'Sample Race',
    name_ja: '',
    venue_slug: 'obihiro',
    on_date: '2027-01-02',
    date_status: 'tentative',
    grade: '',
    pending_grade: '',
    local_grade: '',
    surface: 'dirt',
    distance_m: '1600',
    obstacle: 'false',
    start_local: '',
    source_url: URLS.jra,
    ...overrides,
  };
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8' });
}

test('exits with code 2 when fewer than 2 CLI args are provided', () => {
  const res = runCli([]);
  assert.equal(res.status, 2);
});

test('passes on valid confirmed and tentative rows across JP and US formats', () => {
  const srcDir = createFixtureSources();
  const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-csv-'));
  try {
    const csvPath = makeCsv(csvDir, 'valid.csv', [
      rowBase({ slug: 'oguri-cap-kinen', name_en: 'Oguri Cap Kinen', name_ja: 'オグリキャップ記念', venue_slug: 'kasamatsu', on_date: '2027-05-27', date_status: 'confirmed', distance_m: '1400', source_url: URLS.jra }),
      rowBase({ slug: 'nagoya-kinen', name_en: 'Nagoya Kinen', name_ja: '名古屋記念', venue_slug: 'nagoya', on_date: '2027-01-05', date_status: 'confirmed', local_grade: 'SPI', distance_m: '1700', source_url: URLS.nagoya }),
      rowBase({ slug: 'tokai-oka-sho', name_en: 'Tokai Oka Sho', name_ja: '東海桜花賞', venue_slug: 'nagoya', on_date: '2027-04-06', date_status: 'tentative', local_grade: 'SPI', distance_m: '2100', source_url: URLS.nagoya }),
      rowBase({ slug: 'spring-cup-mizusawa', name_en: 'Spring Cup', name_ja: 'スプリングカップ', venue_slug: 'mizusawa', on_date: '2027-03-08', date_status: 'confirmed', local_grade: 'M2', distance_m: '1400', source_url: URLS.iwate }),
      rowBase({ slug: 'kanazawa-kaimaku-kinen', name_en: 'Kanazawa Keiba Kaimaku Kinen', name_ja: '金沢競馬開幕記念', venue_slug: 'kanazawa', on_date: '2027-03-18', date_status: 'confirmed', local_grade: '重賞', distance_m: '1500', source_url: URLS.kanazawa }),
      rowBase({ slug: 'kotoji-sho', name_en: 'Kotoji Sho', name_ja: '徽軫賞', venue_slug: 'kanazawa', on_date: '2027-11-28', date_status: 'tentative', local_grade: '重賞', distance_m: '1400', source_url: URLS.kanazawa }),
      rowBase({ slug: 'noto-fukko-nighter', name_en: 'Noto Fukko Kinen Hyakumangoku Kagayaki Nighter Sho', name_ja: '能登復興祈念 百万石かがやきナイター賞', venue_slug: 'kanazawa', on_date: '2027-07-25', date_status: 'tentative', local_grade: '重賞', distance_m: '1400', source_url: URLS.kanazawa }),
      rowBase({ slug: 'hokkaido-nisai-sprint', name_en: 'Hokkaido Nisai Sprint', name_ja: '北海道2歳スプリント', venue_slug: 'monbetsu', on_date: '2027-11-02', date_status: 'tentative', local_grade: 'H1', distance_m: '1200', source_url: URLS.hokkaido }),
      rowBase({ slug: 'obihiro-kinen', name_en: 'Obihiro Kinen', name_ja: '帯広記念', venue_slug: 'obihiro', on_date: '2027-01-02', date_status: 'confirmed', local_grade: 'BG1', distance_m: '200', source_url: URLS.banei }),
      rowBase({ slug: 'young-championship', name_en: 'Young Championship', name_ja: 'ヤングチャンピオンシップ', venue_slug: 'obihiro', on_date: '2027-12-28', date_status: 'tentative', local_grade: 'BG2', distance_m: '200', source_url: URLS.banei }),
      rowBase({ slug: 'shinshun-sho', name_en: 'Shinshun Sho', name_ja: '新春賞', venue_slug: 'sonoda', on_date: '2027-01-02', date_status: 'confirmed', local_grade: '重賞I', distance_m: '1870', source_url: URLS.sonoda }),
      rowBase({ slug: 'matron-2yo-pace', name_en: 'Matron Stakes 2-Year-Old Colt & Gelding Pace', venue_slug: 'ballys-dover', on_date: '2027-11-04', date_status: 'tentative', source_url: URLS.usta }),
      rowBase({ slug: 'fanduel-open-pace', name_en: 'FanDuel Championships Open Pace', venue_slug: 'meadowlands', on_date: '2027-11-13', date_status: 'tentative', source_url: URLS.usta }),
      rowBase({ slug: 'bluegrass-2yo-colt-trot', name_en: 'Bluegrass S. 2-Year-Old Colt Trot', venue_slug: 'the-red-mile', on_date: '2027-09-30', date_status: 'tentative', source_url: URLS.redmile }),
      rowBase({ slug: 'dorothy-haughton-memorial', name_en: 'Dorothy Haughton Memorial', venue_slug: 'meadowlands', on_date: '2027-07-10', date_status: 'tentative', source_url: URLS.meadowlands }),
      rowBase({ slug: 'william-r-haughton-memorial', name_en: 'William R. Haughton Memorial', venue_slug: 'meadowlands', on_date: '2027-07-10', date_status: 'tentative', source_url: URLS.meadowlands }),
    ]);
    const res = runCli([srcDir, csvPath]);
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}:\n${res.stdout}\n${res.stderr}`);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(csvDir, { recursive: true, force: true });
  }
});

test('Rule 1a: fails when source_url is not in source directory', () => {
  const srcDir = createFixtureSources();
  const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-csv-'));
  try {
    const csvPath = makeCsv(csvDir, 'bad-url.csv', [
      rowBase({ slug: 'unknown-source-race', name_en: 'Oguri Cap Kinen', name_ja: 'オグリキャップ記念', source_url: 'https://example.com/missing-page' }),
    ]);
    const res = runCli([srcDir, csvPath]);
    assert.notEqual(res.status, 0);
    assert.match(`${res.stdout}\n${res.stderr}`, /unknown-source-race/);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(csvDir, { recursive: true, force: true });
  }
});

test('Rule 1b: fails when race name is absent from matching source file (including bogus Haughton)', () => {
  const srcDir = createFixtureSources();
  const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-csv-'));
  try {
    const csvPath = makeCsv(csvDir, 'bad-name.csv', [
      rowBase({ slug: 'ghost-race', name_en: 'Ghost Stakes', name_ja: '存在しない賞', source_url: URLS.nagoya }),
      rowBase({ slug: 'fake-haughton', name_en: 'Fake Haughton Memorial', venue_slug: 'meadowlands', on_date: '2027-07-10', source_url: URLS.meadowlands }),
    ]);
    const res = runCli([srcDir, csvPath]);
    assert.notEqual(res.status, 0);
    const out = `${res.stdout}\n${res.stderr}`;
    assert.match(out, /ghost-race/);
    assert.match(out, /fake-haughton/);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(csvDir, { recursive: true, force: true });
  }
});

test('Rule 2a: fails when confirmed is used on a 2026-only US schedule or FY2026 Apr-Dec JP race', () => {
  const srcDir = createFixtureSources();
  const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-csv-'));
  try {
    const csvPath = makeCsv(csvDir, 'bad-confirmed-2026.csv', [
      rowBase({ slug: 'us-confirmed-2026', name_en: 'Meadowlands Pace', venue_slug: 'meadowlands', on_date: '2027-07-10', date_status: 'confirmed', source_url: URLS.meadowlands }),
      rowBase({ slug: 'jp-fy2026-apr-confirmed', name_en: 'Tokai Oka Sho', name_ja: '東海桜花賞', venue_slug: 'nagoya', on_date: '2027-04-07', date_status: 'confirmed', local_grade: 'SPI', distance_m: '2100', source_url: URLS.nagoya }),
    ]);
    const res = runCli([srcDir, csvPath]);
    assert.notEqual(res.status, 0);
    const out = `${res.stdout}\n${res.stderr}`;
    assert.match(out, /us-confirmed-2026/);
    assert.match(out, /jp-fy2026-apr-confirmed/);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(csvDir, { recursive: true, force: true });
  }
});

test('Rule 2b: fails when confirmed 2027 date does not match the date in the source file', () => {
  const srcDir = createFixtureSources();
  const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-csv-'));
  try {
    const csvPath = makeCsv(csvDir, 'bad-confirmed-date.csv', [
      rowBase({ slug: 'oguri-wrong-day', name_en: 'Oguri Cap Kinen', name_ja: 'オグリキャップ記念', venue_slug: 'kasamatsu', on_date: '2027-05-28', date_status: 'confirmed', distance_m: '1400', source_url: URLS.jra }),
      rowBase({ slug: 'spring-cup-wrong-day', name_en: 'Spring Cup', name_ja: 'スプリングカップ', venue_slug: 'mizusawa', on_date: '2027-03-07', date_status: 'confirmed', local_grade: 'M2', distance_m: '1400', source_url: URLS.iwate }),
    ]);
    const res = runCli([srcDir, csvPath]);
    assert.notEqual(res.status, 0);
    const out = `${res.stdout}\n${res.stderr}`;
    assert.match(out, /oguri-wrong-day/);
    assert.match(out, /spring-cup-wrong-day/);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(csvDir, { recursive: true, force: true });
  }
});

test('Banei PDF: matches split-char and wrapped-line names with M.D dates strictly', () => {
  const srcDir = createFixtureSources();
  const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sourced-csv-'));
  try {
    const goodPath = makeCsv(csvDir, 'banei-r8-good.csv', [
      rowBase({ slug: 'banei-tokachi-odds-park-hai', name_en: 'Banei Tokachi Odds Park Hai', name_ja: 'ばんえい十勝オッズパーク杯', venue_slug: 'obihiro', on_date: '2027-04-25', date_status: 'tentative', local_grade: 'BG2', distance_m: '200', source_url: URLS.baneiR8 }),
      rowBase({ slug: 'carnation-cup', name_en: 'Carnation Cup', name_ja: 'カーネーションカップ', venue_slug: 'obihiro', on_date: '2027-05-09', date_status: 'tentative', local_grade: 'BG3', distance_m: '200', source_url: URLS.baneiR8 }),
      rowBase({ slug: 'heroines-cup', name_en: 'Heroines Cup', name_ja: 'ヒロインズカップ', venue_slug: 'obihiro', on_date: '2027-01-31', date_status: 'confirmed', local_grade: 'BG1', distance_m: '200', source_url: URLS.baneiR8 }),
      rowBase({ slug: 'irenee-kinen', name_en: 'Irenee Kinen', name_ja: 'イレネー記念', venue_slug: 'obihiro', on_date: '2027-03-14', date_status: 'confirmed', local_grade: 'BG1', distance_m: '200', source_url: URLS.baneiR8 }),
      rowBase({ slug: 'banei-kinen', name_en: 'Banei Kinen', name_ja: 'ばんえい記念', venue_slug: 'obihiro', on_date: '2027-03-21', date_status: 'confirmed', local_grade: 'BG1', distance_m: '200', source_url: URLS.baneiR8 }),
    ]);
    const ok = runCli([srcDir, goodPath]);
    assert.equal(ok.status, 0, `Expected exit 0, got ${ok.status}:\n${ok.stdout}\n${ok.stderr}`);

    const badPath = makeCsv(csvDir, 'banei-r8-bad.csv', [
      rowBase({ slug: 'bogus-splice', name_en: 'Banei Tokachi Cup', name_ja: 'ばんえい十勝カップ', venue_slug: 'obihiro', on_date: '2027-04-25', date_status: 'tentative', local_grade: 'BG2', distance_m: '200', source_url: URLS.baneiR8 }),
      rowBase({ slug: 'carnation-confirmed-2026', name_en: 'Carnation Cup', name_ja: 'カーネーションカップ', venue_slug: 'obihiro', on_date: '2027-05-10', date_status: 'confirmed', local_grade: 'BG3', distance_m: '200', source_url: URLS.baneiR8 }),
      rowBase({ slug: 'heroines-wrong-day', name_en: 'Heroines Cup', name_ja: 'ヒロインズカップ', venue_slug: 'obihiro', on_date: '2027-02-01', date_status: 'confirmed', local_grade: 'BG1', distance_m: '200', source_url: URLS.baneiR8 }),
    ]);
    const bad = runCli([srcDir, badPath]);
    assert.notEqual(bad.status, 0);
    const out = `${bad.stdout}\n${bad.stderr}`;
    assert.match(out, /bogus-splice.*RULE1_NAME/);
    assert.match(out, /carnation-confirmed-2026.*RULE2_CONFIRMED_DATE/);
    assert.match(out, /heroines-wrong-day.*RULE2_CONFIRMED_DATE/);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(csvDir, { recursive: true, force: true });
  }
});
