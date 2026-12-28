import path from 'node:path';
import { createContext } from './validators/csv-reader.ts';
import { validateHorseJockeys } from './validators/horse-jockeys.ts';
import { validateHorseTitles } from './validators/horse-titles.ts';
import { validateHorses } from './validators/horses.ts';
import { validateJockeys } from './validators/jockeys.ts';
import { validateUsSchedule } from './validators/us-schedule.ts';
import { validateVenueEventsUs } from './validators/venue-events-us.ts';
import { validateVenueEvents } from './validators/venue-events.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');

function countErrorsByFile(errors: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const err of errors) {
    const file = err.split(':', 2)[0] ?? 'unknown';
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return counts;
}

function main(): void {
  const ctx = createContext();

  const horses = validateHorses(ctx, DATA_DIR);
  const titleCount = validateHorseTitles(ctx, DATA_DIR, horses.horseSlugs, horses.horseWins);
  const jockeys = validateJockeys(ctx, DATA_DIR);
  const hjCount = validateHorseJockeys(ctx, DATA_DIR, horses.horseSlugs, jockeys.jockeySlugs);
  const events = validateVenueEvents(ctx, DATA_DIR, horses.horseSlugs);
  const usSchedule = validateUsSchedule(ctx, DATA_DIR);
  const usEvents = validateVenueEventsUs(ctx, DATA_DIR, horses.horseSlugs, usSchedule);

  const byFile = countErrorsByFile(ctx.errors);
  const summaryRows: Array<[string, number]> = [
    ['horses.csv', horses.rowCount],
    ['horse-titles.csv', titleCount],
    ['jockeys.csv', jockeys.rowCount],
    ['horse-jockeys.csv', hjCount],
    ['venue-events.csv', events.rowCount],
    ['venues-us.csv', usSchedule.venuesRowCount],
    ['seasons/2027/us-graded.csv', usSchedule.gradedRowCount],
    ['seasons/2027/us-listed.csv', usSchedule.listedRowCount],
    ['venue-events-us.csv', usEvents.rowCount],
  ];

  console.log('=== Unified Content & History Validation Summary ===');
  for (const [file, rows] of summaryRows) {
    const errCount = byFile.get(file) ?? 0;
    console.log(`  ${file.padEnd(28)} ${String(rows).padStart(4)} rows  (${errCount} errors)`);
  }
  console.log(
    `\nUS history targets: ${usEvents.targetVenueCount} venues, ${usEvents.otherGradedCount} other graded, ${usEvents.closedVenueCount} closed`,
  );

  if (ctx.errors.length > 0) {
    console.error(`\nFAILED with ${ctx.errors.length} error(s):`);
    for (const e of ctx.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log('\nOK: All CSV checks passed.');
}

main();
