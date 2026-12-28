import path from 'node:path';
import { createContext } from './validators/csv-reader.ts';
import { validateHorseJockeys } from './validators/horse-jockeys.ts';
import { validateHorseTitles } from './validators/horse-titles.ts';
import { validateHorses } from './validators/horses.ts';
import { validateJockeys } from './validators/jockeys.ts';
import { ALLOWED_VENUES, validateVenueEvents } from './validators/venue-events.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');

function main(): void {
  const ctx = createContext();

  const horses = validateHorses(ctx, DATA_DIR);
  const titleCount = validateHorseTitles(ctx, DATA_DIR, horses.horseSlugs, horses.horseWins);
  const jockeys = validateJockeys(ctx, DATA_DIR);
  const hjCount = validateHorseJockeys(ctx, DATA_DIR, horses.horseSlugs, jockeys.jockeySlugs);
  const events = validateVenueEvents(ctx, DATA_DIR, horses.horseSlugs);

  console.log('=== Content Validation Summary ===');
  console.log(
    `horses.csv:        ${horses.rowCount} rows (US=${horses.countByCountry['US']} [active=${horses.activeByCountry['US']}], JP=${horses.countByCountry['JP']} [active=${horses.activeByCountry['JP']}])`,
  );
  console.log(`horse-titles.csv:  ${titleCount} rows`);
  console.log(`jockeys.csv:       ${jockeys.rowCount} rows (US=${jockeys.countByCountry['US']}, JP=${jockeys.countByCountry['JP']})`);
  console.log(`horse-jockeys.csv: ${hjCount} rows`);
  console.log(`venue-events.csv:  ${events.rowCount} rows`);
  console.log('\nEvents per venue (founding count):');
  for (const v of ALLOWED_VENUES) {
    const count = events.eventCountByVenue[v] ?? 0;
    const founding = events.foundingCountByVenue[v] ?? 0;
    console.log(`  ${v.padEnd(16)} ${String(count).padStart(2)} (founding: ${founding})`);
  }

  if (ctx.errors.length > 0) {
    console.error(`\nFAILED with ${ctx.errors.length} error(s):`);
    for (const e of ctx.errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('\nOK: All content CSV checks passed.');
}

main();
