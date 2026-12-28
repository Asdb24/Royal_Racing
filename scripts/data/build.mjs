// Unified 100%-offline builder for Royal Racing 2027 venues and season CSVs.
// Reads ONLY local files under scripts/data/raw/ and scripts/data/us/data/.
// Writes deterministically (UTF-8 no BOM, LF, RFC 4180):
//   data/venues.csv (156)
//   data/seasons/2027/jra-graded.csv (141)
//   data/seasons/2027/jra-listed.csv (62)
//   data/seasons/2027/nar-dirt.csv (46)
//   data/seasons/2027/us-graded.csv (408)
//   data/seasons/2027/us-listed.csv (208)

import fs from 'node:fs';
import path from 'node:path';
import { buildVenues } from './lib/build-venues.mjs';
import { buildJraGraded } from './lib/build-jra-graded.mjs';
import { buildJraListed } from './lib/build-jra-listed.mjs';
import { buildNarDirt } from './lib/build-nar-dirt.mjs';
import { buildUsRaces } from './lib/build-us-races.mjs';

function countBy(rows, fn) {
  const acc = {};
  for (const r of rows) {
    const key = fn(r);
    acc[key] = (acc[key] || 0) + 1;
  }
  return acc;
}

function printSummary(venues, jraGraded, jraListed, jraTent, narDirt, usGraded, usListed, usOutliers) {
  console.log(`venues:     ${venues.length}`, countBy(venues, (v) => v.organiser));
  console.log(`jra-graded: ${jraGraded.length}`, countBy(jraGraded, (r) => r.date_status));
  console.log(`jra-listed: ${jraListed.length}`, countBy(jraListed, (r) => r.date_status));
  console.log(`nar-dirt:   ${narDirt.length}`, countBy(narDirt, (r) => r.date_status));
  console.log(
    `us-graded:  ${usGraded.length}`,
    countBy(usGraded, (r) => r.date_status),
    'ja:',
    usGraded.filter((r) => r.name_ja).length,
    'synth:',
    usGraded.filter((r) => r.surface === 'synthetic').length,
  );
  console.log(
    `us-listed:  ${usListed.length}`,
    countBy(usListed, (r) => r.date_status),
    'ja:',
    usListed.filter((r) => r.name_ja).length,
    'synth:',
    usListed.filter((r) => r.surface === 'synthetic').length,
  );

  const jraSnapped = jraTent.filter((t) => t.delta !== 364);
  console.log(`JRA tentative snapped away from +364: ${jraSnapped.length}`);
  for (const s of jraSnapped) {
    console.log(`  JP SNAP: ${s.slug} (${s.venue_slug}) ${s.baseDate} -> ${s.on_date} (delta ${s.delta}d)`);
  }
  console.log(`US tentative outliers (|dev| > 7d): ${usOutliers.length}`);
  for (const o of usOutliers) {
    console.log(`  US OUTLIER: ${o.id} ${o.name} (${o.venue}) ${o.base} -> ${o.onDate} (dev ${o.dev}d)`);
  }
}

function main() {
  const jraCalendar = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-calendar-2027.json'), 'utf8'));
  const venues = buildVenues();
  const jraGraded = buildJraGraded();
  const { rows: jraListed, tentativeMeta: jraTent } = buildJraListed(jraCalendar);
  const narDirt = buildNarDirt();
  const reservedJpSlugs = new Set([...jraGraded, ...jraListed, ...narDirt].map((r) => r.slug));
  const { graded: usGraded, listed: usListed, outliers: usOutliers } = buildUsRaces(reservedJpSlugs);

  printSummary(venues, jraGraded, jraListed, jraTent, narDirt, usGraded, usListed, usOutliers);
}

main();
