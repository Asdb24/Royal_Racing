import fs from 'node:fs';
import path from 'node:path';

export const VENUES_HEADER =
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
export const RACES_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url';
export const HORSES_HEADER =
  'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url';
export const TITLES_HEADER = 'horse_slug,title_en,title_ja,title_vi,year';
export const JOCKEYS_HEADER = 'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url';
export const HORSE_JOCKEYS_HEADER = 'horse_slug,jockey_slug';
export const EVENTS_HEADER =
  'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url';

export function writeFixtureFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

export function seedMinimalSeason(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
    ].join('\n') + '\n',
  );
}
