import fs from 'node:fs';
import path from 'node:path';
import { parseCsv, stringifyCsv } from './csv.ts';

/**
 * One-time script converting existing data/ files to the v2 format:
 * - data/venues.csv: surface "both" -> "dirt;turf"
 * - data/seasons/2027/us-featured.csv -> data/seasons/2027/us-graded.csv
 *
 * Leaves jra-graded.csv, jra-listed.csv, and nar-dirt.csv untouched.
 */
function migrateVenues(): void {
  const venuesPath = path.resolve('data/venues.csv');
  const raw = fs.readFileSync(venuesPath, 'utf8');
  const parsed = parseCsv(raw, { rejectBom: true, rejectCrlf: true });
  let converted = 0;

  for (const row of parsed.rows) {
    if (row.surface === 'both') {
      row.surface = 'dirt;turf';
      converted++;
    }
  }

  fs.writeFileSync(venuesPath, stringifyCsv(parsed.headers, parsed.rows), 'utf8');
  console.log(`Updated data/venues.csv: converted ${converted} "both" -> "dirt;turf" rows`);
}

function migrateUsFeatured(): void {
  const oldPath = path.resolve('data/seasons/2027/us-featured.csv');
  const newPath = path.resolve('data/seasons/2027/us-graded.csv');

  if (!fs.existsSync(oldPath)) {
    console.log('data/seasons/2027/us-featured.csv already removed; skipping.');
    return;
  }
  if (fs.existsSync(newPath)) {
    throw new Error('Both us-featured.csv and us-graded.csv exist; resolve manually.');
  }

  const content = fs.readFileSync(oldPath, 'utf8');
  fs.writeFileSync(newPath, content, 'utf8');
  fs.unlinkSync(oldPath);
  console.log('Moved data/seasons/2027/us-featured.csv -> data/seasons/2027/us-graded.csv');
}

migrateVenues();
migrateUsFeatured();
