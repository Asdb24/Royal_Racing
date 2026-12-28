import { isReal2027Date, isValidSourceUrl } from './csv-utils.ts';
import type { VenueMeta, Wave2Group } from './types.ts';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const START_LOCAL_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const ASCII_NAME_RE = /^[\x20-\x7E]+$/;
const BANEI_GRADES = new Set(['BG1', 'BG2', 'BG3']);
const NAR_LOCAL_GRADES = new Set([
  'SI',
  'SII',
  'SIII',
  'S1',
  'S2',
  'S3',
  'H1',
  'H2',
  'H3',
  'M1',
  'M2',
  'M3',
  'SPI',
  'SPII',
  'SPIII',
  '重賞I',
  '重賞II',
  '重賞',
  '準重賞',
  'A',
  'B',
]);
const DISTANCE_BOUNDS: Record<Wave2Group, [number, number]> = {
  'nar-local': [800, 3000],
  banei: [200, 200],
  'us-harness': [805, 3219],
};

export interface RowCheckContext {
  group: Wave2Group;
  file: string;
  rowNum: number;
  venues: Map<string, VenueMeta>;
  seenSlugs: Map<string, string>;
  narDirtKeys: Set<string>;
}

function checkVenueAndSurface(
  row: Record<string, string>,
  ctx: RowCheckContext,
  errors: string[],
): void {
  const prefix = `${ctx.file}:${ctx.rowNum} (${row['slug'] ?? ''})`;
  const venueSlug = row['venue_slug'] ?? '';
  const venue = ctx.venues.get(venueSlug);
  if (!venue) {
    errors.push(`${prefix}: unknown venue_slug "${venueSlug}"`);
    return;
  }
  if (venue.status === 'closed' || venue.status === 'suspended') {
    errors.push(`${prefix}: venue "${venueSlug}" has status "${venue.status}"`);
  }
  const venueDisciplines = venue.discipline.split(';');
  if (ctx.group === 'nar-local') {
    if (venue.organiser !== 'NAR' || !venueDisciplines.includes('gallop')) {
      errors.push(`${prefix}: venue "${venueSlug}" is not an NAR gallop track`);
    }
  } else if (ctx.group === 'banei') {
    if (venueSlug !== 'obihiro' || !venueDisciplines.includes('banei')) {
      errors.push(`${prefix}: banei race must use venue_slug "obihiro"`);
    }
  } else if (ctx.group === 'us-harness') {
    if (venue.country !== 'US' || !venueDisciplines.includes('harness')) {
      errors.push(`${prefix}: venue "${venueSlug}" is not an eligible US harness track`);
    }
  }

  const surface = row['surface'] ?? '';
  if (ctx.group === 'nar-local') {
    const allowed = venue.surface.split(';');
    if (!['dirt', 'turf'].includes(surface) || !allowed.includes(surface)) {
      errors.push(`${prefix}: surface "${surface}" not allowed at "${venueSlug}" (${venue.surface})`);
    }
  } else if (surface !== 'dirt') {
    errors.push(`${prefix}: expected surface "dirt", got "${surface}"`);
  }
}

function checkGradeAndDistance(
  row: Record<string, string>,
  ctx: RowCheckContext,
  errors: string[],
): void {
  const prefix = `${ctx.file}:${ctx.rowNum} (${row['slug'] ?? ''})`;
  if (row['grade'] !== '') errors.push(`${prefix}: grade must be empty, got "${row['grade']}"`);
  if (row['pending_grade'] !== '') errors.push(`${prefix}: pending_grade must be empty`);

  const lg = row['local_grade'] ?? '';
  if (ctx.group === 'banei' && !BANEI_GRADES.has(lg)) {
    errors.push(`${prefix}: invalid banei local_grade "${lg}"`);
  } else if (ctx.group === 'nar-local' && lg !== '' && !NAR_LOCAL_GRADES.has(lg)) {
    errors.push(`${prefix}: unexpected nar-local local_grade "${lg}"`);
  } else if (ctx.group === 'us-harness' && lg !== '') {
    errors.push(`${prefix}: us-harness local_grade must be empty, got "${lg}"`);
  }

  const rawDist = row['distance_m'] ?? '';
  const dist = Number(rawDist);
  const [minD, maxD] = DISTANCE_BOUNDS[ctx.group];
  if (!/^\d+$/.test(rawDist) || !Number.isInteger(dist) || dist < minD || dist > maxD) {
    errors.push(`${prefix}: distance_m "${rawDist}" out of bounds [${minD}, ${maxD}]`);
  }
}

export function validateWave2Row(row: Record<string, string>, ctx: RowCheckContext): string[] {
  const errors: string[] = [];
  const slug = row['slug'] ?? '';
  const prefix = `${ctx.file}:${ctx.rowNum} (${slug})`;

  if (!SLUG_RE.test(slug)) errors.push(`${prefix}: invalid slug`);
  const prevSlug = ctx.seenSlugs.get(slug);
  if (prevSlug) errors.push(`${prefix}: duplicate slug (already in ${prevSlug})`);
  else ctx.seenSlugs.set(slug, `${ctx.file}:${ctx.rowNum}`);

  const nameEn = row['name_en'] ?? '';
  if (!nameEn || !ASCII_NAME_RE.test(nameEn)) {
    errors.push(`${prefix}: name_en must be non-empty ASCII (no macrons): "${nameEn}"`);
  }
  const nameJa = row['name_ja'] ?? '';
  if ((ctx.group === 'nar-local' || ctx.group === 'banei') && !nameJa) {
    errors.push(`${prefix}: name_ja is required for ${ctx.group}`);
  }

  const onDate = row['on_date'] ?? '';
  if (!isReal2027Date(onDate)) errors.push(`${prefix}: invalid 2027 date "${onDate}"`);
  if (ctx.group === 'us-harness' && onDate === '2027-12-25') {
    errors.push(`${prefix}: US harness race must not fall on 2027-12-25`);
  }
  if (!['confirmed', 'tentative'].includes(row['date_status'] ?? '')) {
    errors.push(`${prefix}: invalid date_status "${row['date_status']}"`);
  }
  if (row['obstacle'] !== 'false') errors.push(`${prefix}: obstacle must be "false"`);

  const startLocal = row['start_local'] ?? '';
  if (startLocal !== '' && !START_LOCAL_RE.test(startLocal)) {
    errors.push(`${prefix}: invalid start_local "${startLocal}"`);
  }

  const urlErr = isValidSourceUrl(row['source_url'] ?? '');
  if (urlErr) errors.push(`${prefix}: ${urlErr}`);

  checkVenueAndSurface(row, ctx, errors);
  checkGradeAndDistance(row, ctx, errors);

  if (ctx.group === 'nar-local') {
    const narKey = `${row['venue_slug']}|${onDate}|${nameJa.normalize('NFKC')}`;
    if (ctx.narDirtKeys.has(narKey)) {
      errors.push(`${prefix}: duplicates nar-dirt.csv entry (${narKey})`);
    }
    const nameKey = `${row['venue_slug']}|${nameJa.normalize('NFKC')}`;
    if (ctx.narDirtKeys.has(nameKey)) {
      errors.push(`${prefix}: same venue and name_ja as nar-dirt.csv (${nameKey})`);
    }
  }
  return errors;
}
