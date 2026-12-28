import type { Db } from './client';
import { horses, raceDays, raceSeries, stands, venueEvents, venues } from './schema';

export interface SeededSchemaIds {
  venueId: number;
  seriesId: number;
  standId: number;
}

export async function seedSchemaBase(db: Db): Promise<SeededSchemaIds> {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo',
      nameEn: 'Tokyo Racecourse',
      nameJa: '東京競馬場',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.6625,
      lng: 139.485,
      surface: ['dirt', 'turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      circumferenceM: 2083,
      sourceUrl: 'https://japanracing.jp/en/racing/go_racing/jra_racecourses/course_details/tokyo.html',
    })
    .returning();

  const [series] = await db
    .insert(raceSeries)
    .values({
      slug: 'tokyo-yushun',
      nameEn: 'Tokyo Yushun (Japanese Derby)',
      nameJa: '日本ダービー',
    })
    .returning();

  const [stand] = await db
    .insert(stands)
    .values({
      venueId: venue!.id,
      code: 'main',
      kind: 'reserved',
      capacity: 180,
      covered: true,
      trackView: 'finish',
    })
    .returning();

  return { venueId: venue!.id, seriesId: series!.id, standId: stand!.id };
}

export function insertSampleEvent(
  db: Db,
  venueId: number,
  overrides: Partial<typeof venueEvents.$inferInsert> = {},
) {
  return db.insert(venueEvents).values({
    venueId,
    year: 1933,
    kind: 'founding',
    titleEn: 'Opening day',
    titleJa: '開場',
    titleVi: 'Khai trương',
    summaryEn: 'Tokyo Racecourse opened in Fuchu in 1933.',
    summaryJa: '東京競馬場が1933年に府中で開場しました。',
    summaryVi: 'Trường đua Tokyo khai trương tại Fuchu năm 1933.',
    bodyEn: 'Tokyo Racecourse opened in Fuchu.',
    bodyJa: '東京競馬場が府中に開場しました。',
    bodyVi: 'Trường đua Tokyo khai trương tại Fuchu.',
    featured: true,
    sourceUrl: 'https://en.wikipedia.org/wiki/Tokyo_Racecourse',
    ...overrides,
  });
}

export function insertSampleHorse(
  db: Db,
  overrides: Partial<typeof horses.$inferInsert> = {},
) {
  return db.insert(horses).values({
    slug: 'deep-impact',
    name: 'Deep Impact',
    nameJa: 'ディープインパクト',
    country: 'JP',
    foaledYear: 2002,
    sex: 'horse',
    starts: 14,
    wins: 12,
    recordAsOf: null,
    active: false,
    legend: true,
    silkPattern: 'diamond',
    silkColorA: '#1d4ed8',
    silkColorB: '#facc15',
    sourceUrl: 'https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
    ...overrides,
  });
}

export async function insertSampleDay(
  db: Db,
  venueId: number,
  onDate: string,
  slug = `tokyo-${onDate}`,
) {
  const [day] = await db
    .insert(raceDays)
    .values({
      slug,
      venueId,
      onDate,
      firstRaceAt: new Date(`${onDate}T01:00:00Z`),
      timeEstimated: true,
      status: 'on_sale',
      dateStatus: 'confirmed',
    })
    .returning();
  return day!;
}
